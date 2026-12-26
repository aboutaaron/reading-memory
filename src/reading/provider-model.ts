import { verifyCodexBinary, assertCodexHomeIsolation } from './codex-isolation.js';
import { accessSync, constants } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { homedir } from 'node:os';
export const DEFAULT_READING_MODEL = 'gpt-5.6-luna';
export type CodexModel = { provider: 'codex'; id: string; binary: string; authHome: string; baseUrl?: never; apiKey?: never };
export type ProviderModel = CodexModel | { provider: 'openai' | 'anthropic'; id: string; baseUrl: string; apiKey: string };

/** Bare IDs select OpenAI. Provider prefixes are routing syntax, never sent to the SDK. */
export function resolveProviderModel(model: string, env: NodeJS.ProcessEnv = process.env): ProviderModel {
  if (model.startsWith('codex/')) {
    const id = model.slice(6);
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._:-]*$/.test(id)) throw new Error('Invalid Codex model ID.');
    const binary = env.READING_CODEX_BIN ?? join(homedir(), '.local/bin/codex');
    const authHome = env.READING_CODEX_HOME ?? join(homedir(), '.codex');
    if (!isAbsolute(binary) || !isAbsolute(authHome)) throw new Error('Codex paths must be absolute.');
    accessSync(binary, constants.X_OK);
    accessSync(authHome, constants.R_OK);
    verifyCodexBinary(binary, env.READING_CODEX_SHA256);
    assertCodexHomeIsolation(authHome);
    return { provider: 'codex', id, binary, authHome };
  }
  const match = /^(?:(openai|anthropic)\/)?([a-zA-Z0-9][a-zA-Z0-9._:-]*)$/.exec(model);
  if (!match) throw new Error('Expected an OpenAI model ID or openai/<id> or anthropic/<id>.');
  const provider = (match[1] ?? 'openai') as 'openai' | 'anthropic';
  const key = provider.toUpperCase();
  const apiKey = env[`${key}_API_KEY`]?.trim();
  if (!apiKey) throw new Error('The selected analysis provider has no API key configured.');
  const baseUrl = env[`${key}_BASE_URL`] ?? (provider === 'openai' ? 'https://api.openai.com/v1' : 'https://api.anthropic.com');
  const url = new URL(baseUrl);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error('The selected provider base URL is invalid.');
  }
  return { provider, id: match[2]!, baseUrl, apiKey };
}
