---
title: "feat: Complete persistent development live proof"
date: 2026-12-06
type: feat
artifact_contract: ce-unified-plan/v1
product_contract_source: github-issues-75-79
execution: code
---

# Complete persistent development live proof

## Goal Capsule

Objective: Aaron can assign bounded Reading Memory work once and recover a reviewable result after manager interruption without coordinating workers himself.
Means: Exercise and finish the existing durable manager in two additional real Codex trials (KTD1).
Authority: Implement, test, independently review, commit and prepare draft PRs under the user's lfg request. No merge, deployment, private corpus access or external messaging.
Execution profile: One completion PR atop PR #78; real trial branches are integrated into that completion. The manager owns workers and the primary agent owns integration and final verification.
Stop conditions: Unavailable authenticated runtime, irreconcilable worker identity, or exhausted bounded trial budgets must be reported honestly, with preserved state.

---
## Product Contract

### Summary

Finish #75 and #79 using the existing implementation and one already recorded live trial. Add inspectable completion evidence and reject malformed operator commands, then prove both through real implementation and independent review workers.

### Problem Frame

PR #77 delivered the manager. PR #78 hardens recovery, but its real-worker smoke stopped before completion. Synthetic tests cannot establish that fresh manager processes finish actual worker assignments exactly once.

### Requirements

- R1. Complete two additional bounded real Codex trials, including manager SIGKILL and fresh-process continuation of the same assignment and implementation attempt.
- R2. Preserve existing exact-commit acceptance/review/CI, repository authority, pause/cancel, concurrency, append-only state and bounded retry rules.
- R3. Reject unknown, duplicated, misplaced or missing CLI arguments before assignment or control side effects; valid documented commands remain compatible.
- R4. Expose completed attempt evidence suitable for the notebook: IDs, kind, status, candidate, timing and usage without prompts, findings or private transcript content.
- R5. Record assignment/attempt identities, worker result, independent review, final diff and candidate, no stranded reservation, interventions, retries, elapsed time and available cost for each trial. Distinguish fixtures from live evidence.
- R6. Preserve the analyzer, loopback, corpus and production boundaries. Deliver a reviewable PR; do not claim merge/deployment or unverified Hermes message delivery.

### Scope Boundaries

No replacement orchestration platform, new provider, scheduler installation, private data evaluation, or notification transport changes. Existing first-trial evidence is reused with its original commit; new evidence is tied to new candidates.

---
## Planning Contract

- KTD1. Reuse `scripts/dev-run.mjs` and the SQLite manager with detached Codex workers, not an in-memory agent tree. `scripts/dev-run.test.mjs` already demonstrates the process interruption technique.
- KTD2. Use CLI validation and status evidence as the two bounded improvements; both directly support safe recovery and inspection required by #75/#79. Keep file scopes explicit and serial because both touch the manager.
- KTD3. Preserve worker sandbox modes. If the prior read-only limitation reproduces, inspect actual invocation and runtime errors rather than bypassing it.
- KTD4. Capture only redacted operational evidence in version control. Real logs and state stay outside the checkout. Dollar cost remains unavailable unless the runtime reports it.
- KTD5. During the interrupted proof stop at a locally reviewed result before publication, then integrate into the completion PR under the user's lfg publishing authorization. Do not require the trial to change a production service.

### High-Level Technical Design

```mermaid
sequenceDiagram
  participant Operator
  participant Manager
  participant State as Durable state
  participant Worker as Codex worker
  Operator->>Manager: Assign bounded contract once
  Manager->>State: Reserve stable attempt
  Manager->>Worker: Dispatch implementation
  Note over Manager: Kill manager process
  Operator->>Manager: Fresh process, same run directory
  Manager->>State: Reconcile existing attempt
  Worker->>State: Completed result
  Manager->>Worker: Separate exact-commit review
  Manager->>State: Record verified result
```

Assumption: Two additional locally reviewed trials plus the historical PR-backed trial demonstrate repeatability; the final completion PR supplies final aggregate CI. If a trial exposes a valid review finding, manager-owned repair must be exercised and recorded, never simulated as live evidence.

---
## Implementation Units

### U1. Real interrupted CLI-validation trial

Goal: R1, R2, R3, R5. Dependencies: existing PR #78 manager.
Files: `scripts/lib/dev-manager.mjs`, `scripts/dev-run.test.mjs`, `docs/persistent-development.md`.
Approach: Assign the CLI argument-validation task to a real worker in an isolated checkout; deliberately interrupt its manager and resume with the same run. Run acceptance and independent review, routing actual findings through repair. Pause before publication for evidence inspection.
Test scenarios: unknown flag, duplicate option, missing option value, positional garbage, wrong-verb options and unknown verb fail without changing operational state; valid assign/status/control paths continue to work.
Verification: targeted tests and manager-owned build/full suite pass; one completed implementation attempt and no active reservation after review.

### U2. Real status-evidence trial

Goal: R1, R2, R4, R5. Dependencies: U1 integration.
Files: `scripts/lib/dev-manager.mjs`, `scripts/dev-run.test.mjs`, `docs/persistent-development.md`.
Approach: Assign a second serial real worker task to add an allowlisted attempt summary through status. Use independent review and manager-owned tests before integration.
Test scenarios: finished and active attempts appear once in stable order; candidate/timing/usage match stored records; prompts, findings, log contents and private artifact paths are excluded; no attempt case returns an empty list; historical records with missing optional fields remain readable.
Verification: exact candidate independently reviewed and locally tested; manager/worker attempts counted and no stranded reservation.

### U3. Completion evidence and final delivery

Goal: R2, R5, R6. Dependencies: U1, U2.
Files: `docs/evidence/2026-12-06-orchestration-completion.md`, `docs/persistent-development.md`; any narrow runtime fixes discovered during the real trials require matching regression coverage in `scripts/dev-run.test.mjs`.
Approach: Integrate worker commits, record before/after traces and three-trial accounting, validate the full final candidate, independently review, and publish a draft completion PR referencing both issues and PR #78. Keep any unmet acceptance criterion explicit rather than closing the issue prematurely.
Test expectation: evidence assertions use actual state/Git records; documentation receives consistency review rather than mirror tests.

---
## Verification Contract

Use `TMPDIR=/private/tmp` for canonical macOS temp paths. Relevant checks are `node --test scripts/dev-run.test.mjs`, `npm test`, and `npm run build` with installed dependencies. Full GitHub CI has six Node/umask checks. Review and CI must identify the final candidate SHA. Bound each live trial by attempts, wall time, worker timeout and observed tokens; report actual counters.

## Definition of Done

Both worker improvements are integrated and verified, the real interruption resumes exactly once, three trials are accounted for, and a draft completion PR has final-candidate tests, independent review and decided CI. No abandoned experimental changes enter the diff. Any remaining #75/#79 criterion is explicitly recorded and the corresponding issue remains open; issue closure requires actual completion evidence.
