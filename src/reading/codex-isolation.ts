import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { writeFile } from 'node:fs/promises';
import { readFileSync, statSync, lstatSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import type { CodexModel } from './provider-model.js';

const execute = promisify(execFile);
const hashes = new Map<string, string>();
export function verifyCodexBinary(binary: string, expected: string | undefined) {
  if (!expected || !/^[a-f0-9]{64}$/.test(expected)) throw new Error('Codex requires a verified isolation-test binary SHA-256.');
  const stat = statSync(binary);
  const key = `${binary}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`;
  let actual = hashes.get(key);
  if (!actual) { actual = createHash('sha256').update(readFileSync(binary)).digest('hex'); hashes.clear(); hashes.set(key, actual); }
  if (actual !== expected) throw new Error('Codex binary changed; rerun scripts/verify-codex-isolation.mjs and update READING_CODEX_SHA256 before enabling analysis.');
}

/** Codex currently always injects global AGENTS files, even with project docs off. */
export function assertCodexHomeIsolation(authHome: string) {
  for (const name of ['AGENTS.md', 'AGENTS.override.md']) {
    try { lstatSync(join(authHome, name)); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue; throw error; }
    throw new Error('Codex global instructions prevent isolated reading analysis; use a dedicated login or remove them explicitly.');
  }
}

export async function prepareCodexCatalog(model: CodexModel, dir: string) {
  // --bundled is an offline metadata operation; it does not use the user's auth.
  const { stdout } = await execute(model.binary, ['debug', 'models', '--bundled'], {
    timeout: 5000, maxBuffer: 20_000_000,
    env: { HOME: dir, CODEX_HOME: dir, PATH: '/usr/bin:/bin', RUST_LOG: 'off' }
  });
  const selected = JSON.parse(stdout).models.find((entry: { slug: string }) => entry.slug === model.id);
  if (!selected) throw new Error('Codex model is not in the verified bundled catalog.');
  Object.assign(selected, { shell_type: 'disabled', apply_patch_tool_type: null,
    experimental_supported_tools: [], node_repl_disabled: true, supports_search_tool: false,
    include_skills_usage_instructions: false, include_plugin_usage_instructions: false, include_apps_usage_instructions: false });
  await writeFile(join(dir, 'catalog.json'), JSON.stringify({ models: [selected] }), { mode: 0o600 });
}

export function codexArgs(model: string, dir: string): string[] {
  const args = ['--no-daemon', '-a', 'never', 'exec', '--ignore-user-config', '--ignore-rules', '--ephemeral',
    '--skip-git-repo-check', '--sandbox', 'read-only', '-C', dir, '--json', '--output-schema', join(dir, 'schema.json')];
  const config: Record<string, string | number | boolean> = {
    model, model_provider: 'openai', model_catalog_json: join(dir, 'catalog.json'), model_reasoning_effort: 'low',
    model_instructions_file: join(dir, 'instructions.md'),
    web_search: 'disabled', project_doc_max_bytes: 0, suppress_unstable_features_warning: true,
    'skills.include_instructions': false, 'skills.bundled.enabled': false,
    'memories.use_memories': false, 'memories.generate_memories': false,
    'tools.update_plan.enabled': false, 'history.persistence': 'none',
    sqlite_home: dir, log_dir: join(dir, 'log'),
    'features.skip_host_skill_discovery': true
  };
  for (const feature of ['shell_tool', 'apps', 'plugins', 'remote_plugin', 'hooks', 'multi_agent', 'multi_agent_v2',
    'browser_use', 'computer_use', 'in_app_browser', 'view_image', 'image_generation', 'skill_search', 'tool_suggest',
    'memories', 'shell_snapshot', 'code_mode', 'code_mode_host', 'sleep_tool']) config[`features.${feature}`] = false;
  for (const [key, value] of Object.entries(config)) args.push('-c', `${key}=${JSON.stringify(value)}`);
  args.push('-');
  return args;
}
