import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseCodexEvents, runCodex } from './codex-analysis.js';

const message = { type: 'item.completed', item: { type: 'agent_message', text: '{"summary":"synthetic"}' } };
const done = { type: 'turn.completed', usage: { input_tokens: 12, output_tokens: 8 } };
const events = (...values: unknown[]) => values.map(x => JSON.stringify(x)).join('\n');
test('Codex accepts completed JSON and usage only', () => {
  assert.deepEqual(parseCodexEvents(events({ type: 'item.completed', item: { type: 'error', message: 'nonterminal CLI warning' } }, message, done)), { value: { summary: 'synthetic' }, inputTokens: 12, outputTokens: 8, outputChars: message.item.text.length });
});
test('Codex fails closed on incomplete, failed, invalid, or tool-bearing runs', () => {
  for (const output of [events(message), events(done), 'not json', events(message, { type: 'turn.failed' }),
    events({ type: 'item.started', item: { type: 'command_execution' } }, message, done),
    events({ type: 'item.completed', item: { type: 'mcp_tool_call' } }, message, done),
    events({ ...message, item: { ...message.item, text: 'not json' } }, done)]) assert.throws(() => parseCodexEvents(output));
});
test('Codex subprocess bounds output, errors, and cancellation without exposing payloads', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'reading-codex-test-'));
  try {
    await writeFile(join(dir, 'ok.cjs'), 'process.stdin.resume();process.stdin.on("end",()=>console.log("ok"))');
    assert.equal(await runCodex(process.execPath, [join(dir, 'ok.cjs')], 'private synthetic text', dir, {}), 'ok\n');
    await assert.rejects(runCodex('/nonexistent/codex', [], '', dir, {}), /could not start/);
    await assert.rejects(runCodex(process.execPath, ['-e', 'console.error("PRIVATE SECRET");process.exit(1)'], '', dir, {}), /^Error: Codex analyzer failed/);
    await assert.rejects(runCodex(process.execPath, ['-e', 'process.stdout.write("x".repeat(1100000))'], '', dir, {}), /output limit/);
    const controller = new AbortController();
    const pending = runCodex(process.execPath, ['-e', 'setInterval(()=>{},1000)'], '', dir, {}, controller.signal);
    setTimeout(() => controller.abort(), 25);
    await assert.rejects(pending, /cancelled/);
    await assert.rejects(runCodex(process.execPath, [], '', dir, {}, controller.signal));
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('Codex home instructions fail closed and binary checksum detects upgrades', async () => {
  const { assertCodexHomeIsolation, verifyCodexBinary } = await import('./codex-isolation.js');
  const { createHash } = await import('node:crypto');
  const { symlink } = await import('node:fs/promises');
  const dir = await mkdtemp(join(tmpdir(), 'reading-codex-isolation-test-'));
  try {
    assertCodexHomeIsolation(dir);
    await writeFile(join(dir, 'AGENTS.md'), 'private instructions');
    assert.throws(() => assertCodexHomeIsolation(dir), /global instructions/);
    await rm(join(dir, 'AGENTS.md'));
    await symlink(join(dir, 'missing'), join(dir, 'AGENTS.override.md'));
    assert.throws(() => assertCodexHomeIsolation(dir), /global instructions/);
    const bin = join(dir, 'fake-binary'); await writeFile(bin, 'v1');
    const hash = createHash('sha256').update('v1').digest('hex');
    verifyCodexBinary(bin, hash);
    assert.throws(() => verifyCodexBinary(bin, undefined), /SHA-256/);
    await writeFile(bin, 'v2-new');
    assert.throws(() => verifyCodexBinary(bin, hash), /changed/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
