# Persistent development: real-worker recovery and repeatability

This report supplies the live-worker evidence requested in [#79](https://github.com/aboutaaron/reading-memory/issues/79) and the additional bounded trials requested in [#75](https://github.com/aboutaaron/reading-memory/issues/75). It builds on the manager in #77 and recovery/publication guards in #78.

The current runtime was Node 26.11.1 and authenticated Codex CLI 0.163.0 on macOS. Coding workers used `workspace-write`; separate reviewers used `read-only`. The manager, not the coding worker, ran full acceptance commands. No sandbox bypass, corpus access, production changes, service controls, deployment or external messages were used. Test service controls were mocks.

## Trial accounting

| Trial | Result | Elapsed to reviewed result | Coding retries | Observed tokens including cached input |
| --- | --- | --- | --- | --- |
| Historical ledger verification, October 11 | PR #76, tests/review/CI passed | 554 seconds | 0 | 610,053 |
| CLI validation, December 6 | Interrupted/resumed; failed acceptance on existing host-dependent fixture; cancelled after scope escalation | Not a successful completion | 1 repair attempt | 909,515 |
| Fixture isolation, December 6 | Interrupted/resumed; 566 tests, build, separate exact-commit approval | 182 seconds | 0 | 542,119 |
| Status evidence, December 6 | 577 tests, build, separate exact-commit approval | 154 seconds | 0 | 375,937 |

The three successful bounded trials are the historical ledger trial, fixture isolation and status evidence. The failed CLI trial is additional evidence, not counted as a success. Dollar cost is unavailable. Tokens are input plus output, including cached input, not dollar estimates. The cancelled run's finished repair was not collected into its aggregate token counter; its row sums completed attempt records instead.

The user gave the implementation assignment once and supplied no further task packets or worker coordination. The primary agent selected bounded tasks and integrated results. Agent interventions were deliberate SIGKILL and fresh-process restart, pause before publication, and one scope escalation when the fixture failure could not be repaired inside the CLI task's approved files. No automatic publication is claimed for the two new successful runs: both intentionally stop at a locally tested and independently reviewed result. Their changes are delivered together in the completion PR, whose exact final head carries CI and aggregate review evidence. The historical trial separately proves manager-owned PR publication and CI completion.

## Interrupted proof: fixture isolation

Assignment `fixture-isolation-live-20261206` began at 10:09:01 PST with base `0df474cc8312bc8ac43282e7b8cabac3f28fac06`. Its sole approved file was `scripts/private-backup.test.mjs`.

At 10:09:13 PST the harness confirmed the running implementation attempt and killed manager PID 66578 with SIGKILL. Supervisor PID 66636 remained alive. A fresh process invoked the CLI against the original durable directory; neither the contract nor the task packet was recreated. Subsequent ticks were fresh CLI processes and used only persisted state.

```text
before kill: assignment=fixture-isolation-live-20261206
             attempt=fixture-isolation-live-20261206-001-implement
             attempt_count=1, worker_pid=66636, worker_alive=true
after kill:  same assignment, same attempt, same worker_pid, worker_alive=true
fresh tick:  same assignment, same implementation attempt, attempt_count=1
final:       implementation_results=1, reserved_or_running_attempts=0
             tests.candidate == review.candidate == 0102908c0c2e94c0c0090ebf6cae0dc81f65ff5a
```

The worker reproduced the failure: the old test saw this host's installed LaunchAgent, then its mock rejected bootstrap even after restoring its temporary database successfully. The fix gives subprocesses a fixture-owned home directory and stateful mocked service controls, covering absent, loaded and installed-but-unloaded runners. All original data and permission assertions remain. The final diff is one test file, 64 added and 17 removed lines; production restore scripts are unchanged.

- Implementation session: `01a24c8b-b1f8-7243-96ba-26d914eff8cd`, attempt `001-implement`.
- Manager acceptance: attempt `002-test`, `npm ci`, `npm test` (566/566), `npm run build`, all passed with `TMPDIR=/private/tmp`.
- Independent reviewer: session `01a24c8e-0300-7663-85d7-263b52148170`, attempt `003-review`, candidate `0102908c0c2e94c0c0090ebf6cae0dc81f65ff5a`, approved with zero findings.
- The manager reconciled the review then paused before any publication reservation. All three attempts finished; none remained reserved or running.

## Status-evidence proof

Assignment `status-evidence-live-20261206` began at 10:12:31 PST on integrated base `a54ed9c5ef6e6b2ea8970dc0f803958bc621a2f7`. The worker added an allowlisted `attempt_summaries` field derived from durable attempt records. It preserves recorded order, includes completed/released attempts, and represents missing records without a false success. Prompts, arbitrary findings/reasons, log contents and private artifact paths are excluded from this new field. The surrounding legacy status object remains local operational data, not a public redacted endpoint.

- Implementation session: `01a24c8e-b864-7fa0-af8a-6eaddb4a1cd0`, attempt `001-implement`.
- Candidate: `0cff448639073f7d7101cf9632a58e62f0335697`.
- Three focused SQLite regressions failed before the change and passed afterward. The manager's acceptance attempt `002-test` passed all 577 tests and the build.
- Independent reviewer: session `01a24c90-bdc3-71b1-b610-6879cf731eb9`, attempt `003-review`, approved the exact candidate with zero findings.
- Exactly one completed implementation result and zero reserved/running attempts. Three attempts total; paused before publication.

## Failed CLI trial and correction boundary

The original `cli-validation-live-20261206` manager was also killed and resumed with the same implementation attempt. The worker added complete command validation before contract reads or state changes. Unknown verbs/options, duplicate flags, wrong-verb options, missing values and positional garbage fail before side effects. Its new regressions failed before the fix.

Manager acceptance ran 564 tests: 563 passed and the existing backup fixture failed. The manager automatically dispatched a real repair worker, which diagnosed the host-dependent fixture and respected its file-scope boundary. It added missing-run CLI checks but did not edit the unauthorized fixture. The primary agent paused and cancelled this run, preserved its evidence, integrated the verified CLI changes, and assigned the separate fixture task above. Final focused CLI validation passed 67/67. This exercises actual test-failure routing and scope escalation; it is not evidence of an uninterrupted successful repair-to-readiness loop.

## Reproduction and evidence boundaries

Use the documented contract and CLI in [persistent-development.md](../persistent-development.md). For an interruption trial, assign once, start `run`, observe a running implementation attempt with `status`, kill only the manager, then invoke fresh `tick` processes on the same run directory. On the tick that collects an approved review, phase becomes `publishing` with no active attempt; pause immediately before another tick can reserve publication. Do not leave a scheduler or continuous `run` process active across that boundary.

Private state and raw logs remain under `~/.reading-api/dev-orchestration/completion-20261206/`. The redacted trace and final diffs above are sufficient for review; no transcripts or credentials are committed. No new scheduler jobs were installed. The two successful runs are paused with no live workers; the failed trial is cancelled. Operator-facing status remains inspectable.

Deterministic tests still separately cover review rejection/repair, concurrency, ambiguous publication, stale evidence, budgets, timeout, pause/cancel, unsafe origin destinations and interrupted assignment. They are not represented as live coding trials. Hermes local scheduling was exercised in the [historical report](2026-10-11-persistent-orchestration.md); this run exercised fresh local manager processes. Hermes conversation-origin message delivery, dollar-cost accounting, distributed coordination and private-corpus quality remain unverified integration limits, not claimed capabilities. Token budgets remain observed post-attempt thresholds.
