// These are simulated coding/GitHub adapters with real SQLite, Git and processes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { assign, tick, status } from './lib/dev-manager.mjs';
import { command, git, openDatabase, rootFor, getAttempt, getState, saveState, saveAttempt, processIdentity, validateContract, verifyGithubOrigin } from './lib/dev-state.mjs';

function fixture(t, options = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'dev-run-test-'));
  const repo = join(dir, 'repo'), remote = join(dir, 'remote.git'), root = join(dir, 'runs');
  mkdirSync(repo); git(repo, 'init', '-b', 'main'); git(repo, 'config', 'user.email', 'fixture@example.invalid'); git(repo, 'config', 'user.name', 'Fixture');
  writeFileSync(join(repo, 'target.txt'), '0\n'); git(repo, 'add', '.'); git(repo, 'commit', '-m', 'base');
  git(dir, 'init', '--bare', remote); git(repo, 'remote', 'add', 'origin', remote); git(repo, 'push', '-u', 'origin', 'main');
  // Git config still resolves its effective real-format URLs. Replace only the
  // network transport with an inert SSH fixture backed by a temporary bare repo.
  const ssh = join(dir, 'fixture-ssh');
  writeFileSync(ssh, `#!${process.execPath}
    import { spawnSync } from 'node:child_process';
    const [host, operation] = process.argv.slice(2);
    if (host !== 'git@github.com') process.exit(2);
    if (operation !== "git-upload-pack '/fixture/repo.git'" && operation !== "git-receive-pack '/fixture/repo.git'") process.exit(2);
    const result = spawnSync(operation.split(' ')[0], [${JSON.stringify(remote)}], { stdio: 'inherit' });
    process.exit(result.status ?? 2);`, { mode: 0o700 });
  git(repo, 'config', 'core.sshCommand', ssh);
  git(repo, 'config', 'ssh.variant', 'simple');
  git(repo, 'remote', 'set-url', 'origin', 'ssh://git@github.com/fixture/repo.git');
  const launches = join(dir, 'launches.jsonl'), pr = join(dir, 'pr.json'), creates = join(dir, 'creates');
  const codex = join(dir, 'codex-fixture');
  writeFileSync(codex, `#!${process.execPath}\nimport fs from 'node:fs';\nimport {execFileSync} from 'node:child_process';
    const kind=process.env.DEV_RUN_KIND;
    fs.appendFileSync(${JSON.stringify(launches)},JSON.stringify({kind,id:process.env.DEV_RUN_ATTEMPT})+'\\n');
    await new Promise(r=>setTimeout(r,${options.slow ?? 150}));
    if(kind!=='review')fs.writeFileSync('target.txt',kind==='repair'?'2\\n':'1\\n');
    const findings=kind==='review'&&fs.readFileSync('target.txt','utf8').trim()==='1'?['Change target to 2 to meet review acceptance']:[];
    fs.writeFileSync(process.env.DEV_RUN_OUTPUT,${options.malformed ? "'not-json'" : "JSON.stringify({summary:'fixture result',candidate:process.env.DEV_RUN_CANDIDATE,approved:kind==='review'&&!findings.length,findings})"});
    console.log(JSON.stringify({type:'thread.started',thread_id:process.env.DEV_RUN_ATTEMPT}));
    console.log(JSON.stringify({type:'turn.completed',usage:{input_tokens:2,output_tokens:1}}));`, { mode: 0o700 });
  const gh = join(dir, 'gh-fixture');
  writeFileSync(gh, `#!${process.execPath}\nimport fs from 'node:fs';
    import {execFileSync} from 'node:child_process';
    const args=process.argv.slice(2),file=${JSON.stringify(pr)};
    if(args[args.indexOf('--repo')+1]!=='github.com/fixture/repo')process.exit(2);
    if(args[1]==='list'&&process.env.DEV_RUN_KIND==='publish')await new Promise(r=>setTimeout(r,${options.publishDelay ?? 0}));
    let pr=fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):null;
    if(args[1]==='list')console.log(JSON.stringify(pr?[pr]:[]));
    else if(args[1]==='view')console.log(JSON.stringify(pr));
    else if(args[1]==='create'){
      fs.appendFileSync(${JSON.stringify(creates)},'create\\n');
      pr={url:'https://github.com/fixture/repo/pull/1',state:'OPEN',body:fs.readFileSync(args[args.indexOf('--body-file')+1],'utf8'),headRefOid:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),isDraft:true,statusCheckRollup:[{name:'fixture-ci',status:'COMPLETED',conclusion:'SUCCESS'}]};
      fs.writeFileSync(file,JSON.stringify(pr));
      ${options.ambiguousCreate ? "process.exit(1);" : "console.log(pr.url);"}
    }else if(args[1]==='ready'){pr.isDraft=false;fs.writeFileSync(file,JSON.stringify(pr));}
    else process.exit(2);`, { mode: 0o700 });
  const contract = { version: 1, id: `trial-${Math.random().toString(36).slice(2, 10)}`, approved: true, objective: 'Improve fixture target', acceptance: ['Target is reviewed and tested'], constraints: ['No corpus access'], scope: ['target.txt'], repository: repo, github: 'fixture/repo', base: 'main', tests: [[process.execPath, '-e', 'if(!["1","2"].includes(require("fs").readFileSync("target.txt","utf8").trim()))process.exit(1)']], authority: { push: true, pull_request: true }, required_checks: ['fixture-ci'], budgets: { attempts: 12, wall_seconds: 300, worker_seconds: 30, tokens: 10000 }, codex, gh };
  t.after(() => { rmSync(dir, { recursive: true, force: true }); });
  return { dir, repo, remote, root, contract, launches, pr, creates };
}
async function until(run, predicate, maximum = 250) {
  for (let n = 0; n < maximum; n++) {
    const state = await tick(run);
    if (predicate(state)) return state;
    if (state.control === 'blocked') assert.fail(state.blocker);
    await delay(100);
  }
  assert.fail('workflow did not reach expected state');
}
function attempt(run, id) { const db = openDatabase(rootFor(run)); try { return getAttempt(db, id); } finally { db.close(); } }
function mutate(run, fn) { const db = openDatabase(rootFor(run)); try { db.exec('BEGIN IMMEDIATE'); const s = getState(db, run); fn(s, db); saveState(db, s); db.exec('COMMIT'); return s; } finally { db.close(); } }

test('status attempt summaries are empty before any reservation', async t => {
  const f = fixture(t), s = await assign(f.contract, f.root);
  const actual = status(s.run_dir);
  assert.deepEqual(actual.attempt_summaries, []);
  assert.deepEqual(actual.attempts, []);
  assert.equal(actual.worker, null);
});

test('status attempt summaries use durable records in recorded order and redact private evidence', async t => {
  const f = fixture(t), s = await assign(f.contract, f.root);
  const sensitive = 'SENTINEL_PRIVATE_EVIDENCE';
  const records = [
    { id: 'z-finished', kind: 'review', status: 'finished', candidate: s.base_commit, reserved_at: '2026-12-01T00:00:00Z', started_at: '2026-12-01T00:00:01Z', finished_at: '2026-12-01T00:00:02Z', tokens: 17, session: 'worker-session', result: { ok: true, reason: sensitive, structured: { approved: false, summary: sensitive, findings: [sensitive], candidate: sensitive } } },
    { id: 'b-released', kind: 'implement', status: 'released', finished_at: '2026-12-01T00:00:03Z' },
    { id: 'a-reserved', kind: 'repair', status: 'reserved' },
    { id: 'c-running', kind: 'implement', status: 'running', tokens: 0 },
  ];
  mutate(s.run_dir, (x, db) => {
    x.attempts = records.map(a => a.id); x.attempt = 'c-running';
    // Insert in a different order to ensure status follows the durable run order.
    for (const a of [...records].reverse()) saveAttempt(db, { ...a, run_id: s.id, prompt: sensitive, summary: sensitive, findings: [sensitive], directory: sensitive, cwd: sensitive, args: [sensitive], tests: [[sensitive]] });
  });
  writeFileSync(join(s.run_dir, 'state.json'), JSON.stringify({ attempt_summaries: [sensitive] }));
  const expected = [
    { id: 'z-finished', kind: 'review', status: 'finished', candidate: s.base_commit, reserved_at: '2026-12-01T00:00:00Z', started_at: '2026-12-01T00:00:01Z', finished_at: '2026-12-01T00:00:02Z', tokens: 17, session: 'worker-session', ok: true, approved: false },
    { id: 'b-released', kind: 'implement', status: 'released', finished_at: '2026-12-01T00:00:03Z' },
    { id: 'a-reserved', kind: 'repair', status: 'reserved' },
    { id: 'c-running', kind: 'implement', status: 'running', tokens: 0 },
  ];
  assert.deepEqual(status(s.run_dir).attempt_summaries, expected);
  assert.equal(JSON.stringify(status(s.run_dir).attempt_summaries).includes(sensitive), false);
  mutate(s.run_dir, (x, db) => {
    saveAttempt(db, { ...records[3], run_id: s.id, status: 'finished', result: { ok: false, structured: { approved: sensitive } } });
    x.attempt = null;
  });
  assert.deepEqual(status(s.run_dir).attempt_summaries.at(-1), { id: 'c-running', kind: 'implement', status: 'finished', tokens: 0, ok: false });
});

test('status attempt summaries report missing records without claiming completion', async t => {
  const f = fixture(t), s = await assign(f.contract, f.root);
  mutate(s.run_dir, x => { x.attempts = ['missing-old']; x.attempt = 'missing-current'; });
  const actual = status(s.run_dir);
  assert.deepEqual(actual.attempt_summaries, [{ id: 'missing-old', status: 'missing' }, { id: 'missing-current', status: 'missing' }]);
  assert.equal(actual.worker.status, 'missing');
  assert.equal(actual.worker.alive, false);
  assert.equal(actual.phase, s.phase);
});
async function finishedAttempt(run, id, timeoutMs = 45000) {
  const db = openDatabase(rootFor(run));
  const deadline = performance.now() + timeoutMs;
  let a;
  try {
    // Observe the durable worker record without repeatedly acquiring the manager's
    // write transaction. A CI scheduler delay is not an orchestration transition.
    while (performance.now() < deadline) {
      a = getAttempt(db, id);
      if (a?.status === 'finished') return a;
      await delay(100);
    }
    const s = getState(db, run);
    assert.fail(`Attempt did not finish within ${timeoutMs}ms: ${JSON.stringify({ id, phase: s.phase, control: s.control, status: a?.status, pid: a?.pid, supervisor_matches: a?.pid ? processIdentity(a.pid) === a.identity : false, child_pid: a?.child_pid, result: a?.result })}`);
  } finally { db.close(); }
}

function cli(args, dir) {
  return spawnSync(process.execPath, [resolve('scripts/dev-run.mjs'), ...args], {
    encoding: 'utf8', timeout: 10000,
    env: { ...process.env, READING_API_DATA_DIR: join(dir, 'default-data') }
  });
}
function snapshot(dir) {
  return readdirSync(dir, { recursive: true, withFileTypes: true }).map(entry => {
    const path = join(entry.parentPath, entry.name);
    return [path, entry.isDirectory() ? null : readFileSync(path).toString('base64')];
  }).sort(([a], [b]) => a.localeCompare(b));
}

test('CLI rejects malformed assignment before contract reads or state creation', async t => {
  const f = fixture(t);
  const file = join(f.dir, 'contract.json');
  writeFileSync(file, JSON.stringify(f.contract));
  const base = ['assign', '--contract', file, '--root', f.root];
  const cases = [
    ['assign', '--contract', file, '--rooot', f.root],
    [...base, '--unknown', 'value'], [...base, '--root', f.root],
    [...base, '--contract', file], [...base, 'extra'], [...base, '--run', 'unused'],
    [...base, '--root'], ['assign', '--contract'], ['assign', '--root', f.root],
    ['assign', '--contract', '--root', f.root], ['assign', '--contract', ''],
    ['bogus', '--run', join(f.root, 'development', 'missing')], [],
    ['assign', '--contract', join(f.dir, 'missing.json'), '--unknown', 'value']
  ];
  for (const args of cases) await t.test(JSON.stringify(args), () => {
    const result = cli(args, f.dir);
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /Usage:|Unknown|Unexpected|Duplicate|needs a value|required/);
    assert.doesNotMatch(result.stderr, /ENOENT|JSON/);
    assert.equal(existsSync(f.root), false, 'explicit root must remain absent');
    assert.equal(existsSync(join(f.dir, 'default-data')), false, 'default root must remain absent');
  });
});

test('CLI rejects malformed run commands without changing operational state', async t => {
  const f = fixture(t); const s = await assign(f.contract, f.root);
  // Even a regressed resume cannot dispatch a worker from this expired fixture.
  mutate(s.run_dir, x => { x.control = 'paused'; x.deadline = 0; });
  const before = snapshot(f.root);
  for (const verb of ['status', 'tick', 'run', 'pause', 'resume', 'cancel', 'bogus']) {
    for (const extra of [['--unknown', 'value'], ['--run', s.run_dir], ['extra'], ['--root', f.root], ['--contract', 'unused'], ['--run']]) {
      await t.test(`${verb} ${extra.join(' ')}`, () => {
        const result = cli([verb, '--run', s.run_dir, ...extra], f.dir);
        assert.equal(result.status, 1, result.stderr);
        assert.match(result.stderr, /Usage:|Unknown|Unexpected|Duplicate|needs a value|required/);
        assert.deepEqual(snapshot(f.root), before, 'no database, ledger or projection changes');
        assert.equal(existsSync(f.launches), false);
      });
    }
  }
  for (const args of [['status'], ['tick', '--run'], ['pause', '--run', '--root', f.root], ['cancel', '--run', '']]) {
    const result = cli(args, f.dir);
    assert.equal(result.status, 1, result.stderr);
    assert.deepEqual(snapshot(f.root), before);
  }
});

test('CLI rejects malformed commands before opening a nonexistent run', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'dev-run-cli-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const run = join(dir, 'runs', 'development', 'missing');
  const before = snapshot(dir);
  for (const verb of ['status', 'tick', 'run', 'pause', 'resume', 'cancel', 'bogus']) {
    await t.test(verb, () => {
      const result = cli([verb, '--run', run, '--rooot', dir], dir);
      assert.equal(result.status, 1, result.stderr);
      assert.match(result.stderr, /Usage:|Unknown option/);
      assert.doesNotMatch(result.stderr, /ENOENT|SQLITE|Unknown run/);
      assert.deepEqual(snapshot(dir), before, 'invalid input must not create operational directories or a database');
    });
  }
});

test('CLI documented assignment and run forms still work', t => {
  const f = fixture(t); const file = join(f.dir, 'contract.json');
  writeFileSync(file, JSON.stringify(f.contract));
  const invoke = args => {
    const result = cli(args, f.dir);
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout).state;
  };
  const explicit = invoke(['assign', '--root', f.root, '--contract', file]);
  const implicit = invoke(['assign', '--contract', file]);
  assert.equal(explicit.run_dir, join(f.root, 'development', f.contract.id));
  assert.equal(implicit.run_dir, join(f.dir, 'default-data', 'runs', 'development', f.contract.id));
  assert.equal(invoke(['status', '--run', explicit.run_dir]).phase, 'assigned');
  assert.equal(invoke(['pause', '--run', explicit.run_dir]).control, 'paused');
  assert.equal(invoke(['tick', '--run', explicit.run_dir]).control, 'paused');
  assert.equal(invoke(['run', '--run', explicit.run_dir]).control, 'paused');
  assert.equal(invoke(['cancel', '--run', explicit.run_dir]).phase, 'cancelled');
  assert.equal(invoke(['resume', '--run', explicit.run_dir]).phase, 'cancelled');
  assert.equal(existsSync(f.launches), false);
});

test('simulated end-to-end: killed manager, fresh process, separate review repair and ambiguous PR response', { timeout: 60000 }, async t => {
  const f = fixture(t, { ambiguousCreate: true, slow: 400 });
  const s = await assign(f.contract, f.root);
  const manager = spawn(process.execPath, [resolve('scripts/dev-run.mjs'), 'run', '--run', s.run_dir], { stdio: 'ignore' });
  for (let n = 0; n < 100 && !existsSync(f.launches); n++) await delay(50);
  assert.ok(existsSync(f.launches), 'implementation began before interrupt');
  manager.kill('SIGKILL'); await new Promise(r => manager.once('exit', r));
  const interrupted = status(s.run_dir); assert.equal(interrupted.phase, 'implementing');
  assert.equal(interrupted.attempts.length, 1);
  // A fresh CLI process reconciles persisted worker/Git state, no chat context.
  const recovered = JSON.parse(command(process.execPath, [resolve('scripts/dev-run.mjs'), 'tick', '--run', s.run_dir]));
  assert.equal(recovered.state.id, s.id);
  const done = await until(s.run_dir, state => state.phase === 'ready');
  assert.equal(done.tests.candidate, done.candidate); assert.equal(done.review.candidate, done.candidate); assert.equal(done.ci.candidate, done.candidate);
  assert.equal(readFileSync(join(done.worktree, 'target.txt'), 'utf8'), '2\n');
  const launches = readFileSync(f.launches, 'utf8').trim().split('\n').map(JSON.parse);
  assert.deepEqual(launches.map(l => l.kind), ['implement', 'review', 'repair', 'review']);
  assert.equal(new Set(launches.map(l => l.id)).size, launches.length);
  assert.equal(readFileSync(f.creates, 'utf8'), 'create\n');
  const before = done.attempts.length;
  assert.equal((await tick(s.run_dir)).attempts.length, before, 'ready retries do not replay actions');
});

test('simulated contention: two managers, pause drains, resume reuses worker', { timeout: 30000 }, async t => {
  const f = fixture(t, { slow: 1500 }); const s = await assign(f.contract, f.root);
  const invoke = () => new Promise((done, reject) => {
    const p = spawn(process.execPath, [resolve('scripts/dev-run.mjs'), 'tick', '--run', s.run_dir], { stdio: 'ignore' });
    p.once('exit', code => code === 0 ? done() : reject(new Error('tick failed')));
  });
  await Promise.all([invoke(), invoke()]);
  assert.equal(status(s.run_dir).attempts.length, 1, JSON.stringify(status(s.run_dir)));
  for (let n = 0; n < 100 && !existsSync(f.launches); n++) await delay(50);
  const paused = await tick(s.run_dir, 'pause'); assert.equal(paused.control, 'paused');
  await delay(3500);
  assert.equal((await tick(s.run_dir)).attempts.length, 1);
  assert.equal(readFileSync(f.launches, 'utf8').trim().split('\n').length, 1);
  await tick(s.run_dir, 'resume');
  assert.equal(status(s.run_dir).phase, 'testing');
});

test('contract authorization, operational boundary, deadline and required check gates fail closed', { timeout: 30000 }, async t => {
  const f = fixture(t);
  assert.throws(() => validateContract({ ...f.contract, approved: false }), /approved/);
  assert.throws(() => validateContract({ ...f.contract, required_checks: [] }), /required_checks/);
  assert.throws(() => validateContract({ ...f.contract, authority: { ...f.contract.authority, merge: true } }), /merging/);
  await assert.rejects(assign(f.contract, join(f.repo, 'not-yet-created')), /outside a Git checkout/);
  const s = await assign(f.contract, f.root);
  const db = openDatabase(rootFor(s.run_dir));
  db.exec('BEGIN IMMEDIATE'); const expired = getState(db, s.run_dir); expired.deadline = Date.now() - 1; saveState(db, expired); db.exec('COMMIT'); db.close();
  const stopped = await tick(s.run_dir); assert.equal(stopped.control, 'blocked'); assert.equal(stopped.attempts.length, 0);
});

test('cancel terminates a verified active supervisor and does not relaunch', { timeout: 20000 }, async t => {
  const f = fixture(t, { slow: 10000 }); const s = await assign(f.contract, f.root); const started = await tick(s.run_dir);
  for (let n = 0; n < 100 && !existsSync(f.launches); n++) await delay(50);
  assert.ok(existsSync(f.launches));
  const cancelling = await tick(s.run_dir, 'cancel'); assert.equal(cancelling.control, 'cancelling');
  const cancelled = await until(s.run_dir, x => x.phase === 'cancelled');
  assert.equal(cancelled.attempts.length, 1); assert.equal(attempt(s.run_dir, started.attempt).status, 'finished');
  assert.equal((await tick(s.run_dir, 'resume')).phase, 'cancelled');
});

test('crash after commit and interrupted review worktree creation reconcile without repeated implementation', { timeout: 20000 }, async t => {
  const f = fixture(t); const s = await assign(f.contract, f.root); const started = await tick(s.run_dir);
  for (let n = 0; n < 100 && attempt(s.run_dir, started.attempt).status !== 'finished'; n++) await delay(50);
  git(started.worktree, 'add', '--all'); git(started.worktree, 'commit', '-m', `${s.contract.objective.slice(0, 100)} [${s.id}]`);
  const committed = git(started.worktree, 'rev-parse', 'HEAD');
  assert.equal((await tick(s.run_dir)).candidate, committed);
  const reviewing = await until(s.run_dir, x => x.phase === 'reviewing');
  const directory = join(s.run_dir, 'attempts', `${s.id}-${String(reviewing.attempts.length + 1).padStart(3, '0')}-review`);
  mkdirSync(directory, { recursive: true }); git(f.repo, 'worktree', 'add', '--detach', join(directory, 'review'), committed);
  const reviewStarted = await tick(s.run_dir); assert.equal(reviewStarted.control, 'active');
  await until(s.run_dir, x => x.phase === 'repairing');
  const db = openDatabase(rootFor(s.run_dir)); db.prepare('DELETE FROM runs WHERE id=?').run(s.id); db.close();
  writeFileSync(join(s.run_dir, 'state.json'), '{}');
  assert.equal(status(s.run_dir).phase, 'repairing', 'rebuild reads authoritative transition history');
  const same = await assign(f.contract, f.root); assert.equal(same.id, s.id);
  await assert.rejects(assign({ ...f.contract, objective: 'different' }, f.root), /different contract/);
});

test('required CI and final ready reconciliation reject missing, skipped, failing and different-SHA checks', { timeout: 20000 }, async t => {
  const f = fixture(t); const s = await assign(f.contract, f.root);
  const atCI = await until(s.run_dir, x => x.phase === 'ci');
  const original = JSON.parse(readFileSync(f.pr, 'utf8'));
  for (const [checks, expected] of [[[], 'active'], [[{ name: 'fixture-ci', status: 'COMPLETED', conclusion: 'SKIPPED' }], 'blocked'], [[{ name: 'fixture-ci', status: 'COMPLETED', conclusion: 'FAILURE' }], 'blocked']]) {
    mutate(s.run_dir, x => { x.phase = 'ci'; x.control = 'active'; });
    writeFileSync(f.pr, JSON.stringify({ ...original, statusCheckRollup: checks }));
    assert.equal((await tick(s.run_dir)).control, expected);
    assert.equal(status(s.run_dir).phase, 'ci');
  }
  mutate(s.run_dir, x => { x.phase = 'ci'; x.control = 'active'; });
  writeFileSync(f.pr, JSON.stringify({ ...original, headRefOid: s.base_commit }));
  assert.match((await tick(s.run_dir)).blocker, /head drifted/);
  // A non-draft PR cannot turn an ambiguous ready failure into success if CI failed.
  mutate(s.run_dir, (x, db) => { x.phase = 'readying'; x.control = 'active'; x.attempt = `${s.id}-synthetic-ready`; saveAttempt(db, { id: x.attempt, run_id: s.id, kind: 'ready', status: 'finished', tokens: 0, result: { ok: false } }); });
  writeFileSync(f.pr, JSON.stringify({ ...original, isDraft: false, statusCheckRollup: [{ name: 'fixture-ci', status: 'COMPLETED', conclusion: 'FAILURE' }] }));
  assert.equal((await tick(s.run_dir)).control, 'blocked');
  assert.notEqual(status(s.run_dir).phase, 'ready');
  // New local changes invalidate old review/test evidence before any publication.
  mutate(s.run_dir, x => { x.phase = 'publishing'; x.control = 'active'; x.attempt = null; });
  writeFileSync(join(atCI.worktree, 'target.txt'), '3\n');
  assert.match((await tick(s.run_dir)).blocker, /drifted/);
});

test('paused reserved supervisor, uncertain lost identity and exhausted budgets never launch another worker', { timeout: 10000 }, async t => {
  const f = fixture(t); const s = await assign(f.contract, f.root); const id = `${s.id}-reserved`;
  mutate(s.run_dir, (x, db) => { x.control = 'paused'; x.attempt = id; x.attempts = [id]; saveAttempt(db, { id, run_id: s.id, status: 'reserved' }); });
  command(process.execPath, [resolve('scripts/lib/dev-supervisor.mjs'), s.run_dir, id]);
  assert.equal(attempt(s.run_dir, id).status, 'reserved'); assert.equal(existsSync(f.launches), false);
  mutate(s.run_dir, (x, db) => { x.control = 'active'; saveAttempt(db, { id, run_id: s.id, status: 'running', pid: process.pid, identity: 'not-this-process' }); });
  assert.match((await tick(s.run_dir)).blocker, /identity lost/);
  assert.match((await tick(s.run_dir, 'resume')).blocker, /identity lost/);
  mutate(s.run_dir, x => { x.control = 'active'; x.attempt = null; x.tokens = x.contract.budgets.tokens; });
  assert.match((await tick(s.run_dir)).blocker, /token budget/);
  mutate(s.run_dir, x => { x.control = 'active'; x.tokens = 0; x.phase = 'implementing'; x.attempts = Array(x.contract.budgets.attempts).fill('used'); });
  assert.match((await tick(s.run_dir)).blocker, /Attempt budget/);
});

test('foreign remote branch is never pushed over before PR ownership reconciliation', { timeout: 60000 }, async t => {
  // Deliberately exceed the old 150 × 50ms polling allowance while remaining
  // within the approved 30s worker budget, as can happen on a busy CI runner.
  const f = fixture(t, { publishDelay: 12000 }); const s = await assign(f.contract, f.root);
  const publishing = await until(s.run_dir, x => x.phase === 'publishing');
  git(f.repo, 'push', 'origin', `${s.base_commit}:refs/heads/${s.branch}`);
  const started = await tick(s.run_dir);
  const completed = await finishedAttempt(s.run_dir, started.attempt);
  assert.equal(completed.kind, 'publish'); assert.equal(completed.result.ok, false);
  const stopped = await tick(s.run_dir);
  assert.equal(stopped.control, 'blocked');
  assert.equal(git(f.repo, 'ls-remote', '--heads', 'origin', `refs/heads/${s.branch}`).split(/\s/)[0], s.base_commit);
  assert.equal(existsSync(f.creates), false); assert.notEqual(publishing.candidate, s.base_commit);
});

test('real supervisor worker deadline terminates the owned child and fails closed', { timeout: 20000 }, async t => {
  const f = fixture(t, { slow: 20000 }); f.contract.budgets.worker_seconds = 10;
  const s = await assign(f.contract, f.root); const started = await tick(s.run_dir);
  let stopped;
  for (let n = 0; n < 150; n++) { stopped = await tick(s.run_dir); if (stopped.control === 'blocked') break; await delay(100); }
  assert.equal(stopped.control, 'blocked'); assert.equal(stopped.attempts.length, 1);
  const a = attempt(s.run_dir, started.attempt);
  assert.equal(a.status, 'finished'); assert.equal(a.result.reason, 'worker deadline exceeded');
  assert.notEqual(processIdentity(a.child_pid), a.child_identity, 'owned child is no longer alive');
  assert.equal((await tick(s.run_dir)).attempts.length, 1);
});

test('malformed coding result is rejected without committing worker changes', { timeout: 10000 }, async t => {
  const f = fixture(t, { malformed: true }); const s = await assign(f.contract, f.root); await tick(s.run_dir);
  let stopped;
  for (let n = 0; n < 100; n++) { stopped = await tick(s.run_dir); if (stopped.control === 'blocked') break; await delay(50); }
  assert.equal(stopped.control, 'blocked'); assert.equal(stopped.candidate, null);
  assert.equal(git(stopped.worktree, 'rev-parse', 'HEAD'), s.base_commit);
});

test('ready supervisor refuses remote changes after prior CI gate, before external ready mutation', { timeout: 20000 }, async t => {
  const f = fixture(t); const s = await assign(f.contract, f.root);
  await until(s.run_dir, x => x.phase === 'readying');
  const original = JSON.parse(readFileSync(f.pr, 'utf8'));
  const changes = [{ statusCheckRollup: [] }, { headRefOid: s.base_commit }, { statusCheckRollup: [{ name: 'fixture-ci', status: 'COMPLETED', conclusion: 'FAILURE' }] }];
  for (const change of changes) {
    writeFileSync(f.pr, JSON.stringify({ ...original, ...change }));
    mutate(s.run_dir, x => { x.phase = 'readying'; x.control = 'active'; x.attempt = null; });
    await tick(s.run_dir);
    let stopped;
    for (let n = 0; n < 100; n++) { stopped = await tick(s.run_dir); if (stopped.control === 'blocked') break; await delay(50); }
    assert.equal(stopped.control, 'blocked');
    assert.equal(JSON.parse(readFileSync(f.pr, 'utf8')).isDraft, true, 'gh ready never ran');
  }
});

test('scope checks permit exact nested new files and require both sides of staged renames', { timeout: 15000 }, async t => {
  for (const scenario of ['new-file', 'allowed-rename', 'outside-source-rename']) {
    const f = fixture(t);
    f.contract.scope = scenario === 'outside-source-rename' ? ['nested/new file.mjs'] : ['target.txt', 'nested/new file.mjs'];
    const s = await assign(f.contract, f.root); const started = await tick(s.run_dir);
    for (let n = 0; n < 100 && attempt(s.run_dir, started.attempt).status !== 'finished'; n++) await delay(50);
    assert.equal(attempt(s.run_dir, started.attempt).status, 'finished');
    mkdirSync(join(started.worktree, 'nested'));
    if (scenario === 'new-file') writeFileSync(join(started.worktree, 'nested/new file.mjs'), 'export const value = 1;\n');
    else git(started.worktree, 'mv', 'target.txt', 'nested/new file.mjs');
    const collected = await tick(s.run_dir);
    if (scenario === 'outside-source-rename') {
      assert.equal(collected.control, 'blocked'); assert.match(collected.blocker, /outside the approved scope/);
      assert.equal(git(started.worktree, 'rev-parse', 'HEAD'), s.base_commit);
    } else {
      assert.equal(collected.control, 'active', collected.blocker); assert.equal(collected.phase, 'testing');
      assert.ok(git(started.worktree, 'ls-tree', '-r', '--name-only', collected.candidate).includes('nested/new file.mjs'));
    }
  }
});

test('approved repository is the sole resolved fetch and push destination', async t => {
  const f = fixture(t);
  assert.doesNotThrow(() => verifyGithubOrigin(f.repo, 'Fixture/Repo'));
  git(f.repo, 'config', '--add', 'remote.origin.pushurl', 'git@github.com:fixture/repo.git');
  assert.doesNotThrow(() => verifyGithubOrigin(f.repo, 'fixture/repo'));
  git(f.repo, 'config', '--add', 'remote.origin.pushurl', 'https://github.com/fixture/repo');
  assert.throws(() => verifyGithubOrigin(f.repo, 'fixture/repo'), /uniquely match/);
  git(f.repo, 'config', '--unset-all', 'remote.origin.pushurl');
  git(f.repo, 'config', 'url.https://github.com/fixture/unapproved.pushInsteadOf', 'ssh://git@github.com/fixture/repo.git');
  assert.throws(() => verifyGithubOrigin(f.repo, 'fixture/repo'), /uniquely match/);
});

test('publication fails closed when the checkout destination does not match the contract', { timeout: 30000 }, async t => {
  const f = fixture(t);
  const s = await assign(f.contract, f.root);
  await until(s.run_dir, x => x.phase === 'publishing');
  git(f.repo, 'remote', 'set-url', '--push', 'origin', 'ssh://git@github.com/fixture/unapproved.git');
  const stop = await until(s.run_dir, x => x.control === 'blocked');
  assert.match(stop.blocker, /publish attempt failed/);
  assert.match(readFileSync(join(attempt(s.run_dir, stop.attempts.at(-1)).directory, 'private.log'), 'utf8'), /approved GitHub repository/);
  assert.equal(existsSync(f.creates), false);
  assert.equal(git(f.remote, 'branch', '--list', s.branch), '');
});

test('pausing releases an unclaimed reservation across runs; a late claimant cannot act', { timeout: 30000 }, async t => {
  const f = fixture(t, { slow: 1700 });
  const first = await assign(f.contract, f.root);
  const second = await assign({ ...f.contract, id: first.id + '-second' }, f.root);
  git(f.repo, 'worktree', 'add', '-b', first.branch, first.worktree, first.base_commit);
  const old = first.id + '-001-implement';
  mutate(first.run_dir, (s, db) => {
    s.phase = 'implementing';
    s.attempt = old;
    s.attempts = [old];
    saveAttempt(db, { id: old, run_id: s.id, kind: 'implement', status: 'reserved' });
  });
  const paused = await tick(first.run_dir, 'pause');
  assert.equal(paused.attempt, null);
  assert.equal(attempt(first.run_dir, old).status, 'released');
  command(process.execPath, [resolve('scripts/lib/dev-supervisor.mjs'), first.run_dir, old]);
  assert.equal(existsSync(f.launches), false);
  const running = await tick(second.run_dir);
  assert.ok(running.attempt);
  const resumed = await tick(first.run_dir, 'resume');
  assert.equal(resumed.attempt, null);
  assert.match(resumed.next_action, /waiting for shared worker slot/);
  await finishedAttempt(second.run_dir, running.attempt);
  const replacement = await tick(first.run_dir);
  assert.equal(replacement.attempt, first.id + '-002-implement');
  await finishedAttempt(first.run_dir, replacement.attempt);
  assert.ok(!readFileSync(f.launches, 'utf8').includes(old), 'the released worker never starts');
});

test('assignment retries a partially initialized ledger once without losing recorded evidence', async t => {
  const f = fixture(t);
  const dir = join(f.root, 'development', f.contract.id);
  const inputs = { task_id: f.contract.id, objective: f.contract.objective };
  mkdirSync(dir, { recursive: true });
  const prior = JSON.stringify({ run_id: f.contract.id, workflow: 'development', created_at: '2026-11-29T11:00:00Z', inputs });
  writeFileSync(join(dir, 'inputs.json'), prior);
  writeFileSync(join(dir, 'events.jsonl'), '');
  const file = join(f.dir, 'contract.json');
  writeFileSync(file, JSON.stringify(f.contract));
  for (let i = 0; i < 2; i++) {
    const result = JSON.parse(command(process.execPath, [resolve('scripts/dev-run.mjs'), 'assign', '--contract', file, '--root', f.root]));
    assert.equal(result.state.phase, 'assigned');
  }
  assert.equal(readFileSync(join(dir, 'inputs.json'), 'utf8'), prior);
  assert.equal(JSON.parse(readFileSync(join(dir, 'outputs.json'), 'utf8')).status, 'active');
  const events = readFileSync(join(dir, 'events.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  assert.deepEqual(events.map(e => e.kind), ['run_started', 'custom:dev-transition']);
  assert.equal(events[0].ts, '2026-11-29T11:00:00Z');
  assert.ok(existsSync(join(dir, 'contract.json')));
  assert.ok(existsSync(join(dir, 'run.md')));
});

test('assignment refuses a conflicting startup ledger instead of rewriting it', async t => {
  const f = fixture(t);
  const dir = join(f.root, 'development', f.contract.id);
  mkdirSync(dir, { recursive: true });
  const prior = JSON.stringify({ run_id: f.contract.id, workflow: 'development', created_at: '2026-11-29T11:00:00Z', inputs: { task_id: f.contract.id, objective: 'A different objective' } });
  writeFileSync(join(dir, 'inputs.json'), prior);
  await assert.rejects(assign(f.contract, f.root), /does not match unfinished initialization/);
  assert.equal(readFileSync(join(dir, 'inputs.json'), 'utf8'), prior);
  assert.equal(existsSync(join(dir, 'events.jsonl')), false);
});
