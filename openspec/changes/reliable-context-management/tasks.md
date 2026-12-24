# Tasks

Paths such as `src/`, `test/`, `worker.ts` and `README.md` are relative to `packages/pi-context/`. The development dependency is Pi Roam 1.11.0, the baseline of this repository. The working copy contains partial 0.2.0 changes. Checked items identify existing artifacts, not release acceptance. Verify existing work before replacing it. Keep private session logs out of the repository.

## 1. P0: Establish the baseline and prove cancellation

- [x] 1.1 Document the replay in `proposal.md` and `design.md`. Distinguish 530 requests, 30 cuts, three fallbacks and 87 opportunities from actual historian calls.
- [x] 1.2 Provide synthetic tests for an ineffective swap and an uncovered prefix. `test/safety.test.ts` contains previously pruned output, a small chapter and entries 3 and 4 without 1 and 2.
- [x] 1.3 Reproduce the 0.1.0 counterexample near 406,822 estimated tokens with and without the ineffective chapter. Verify the low-pressure GPT control stays unchanged. Add independent cold count fixtures for 386,400 versus 345,000 and 378,000 versus 472,500.
- [x] 1.4 Before changing dispatch, probe a counting fake provider on the development and active Roam builds. Record build ID, Durable version and code fingerprint, Node version and summary output cap. Compare a thrown exception with explicit `abortTask` and abort-signal observation. Prove zero dispatch, no deadlock and exactly one subsequent valid call. Block release on any unsupported target.

## 2. P0: Preserve existing sessions and rollback

- [x] 2.1 Provide notebook, reset and compatibility fixtures. `test/durability.test.ts` covers native compaction, empty notes, repeated reads, reset with and without text, v2 cuts and undo.
- [x] 2.2 Verify `src/log.ts` and `src/engine.ts` in Durable. Reading, writing and inspecting after compaction must agree on one current note. Reset must not resurrect previous contents.
- [x] 2.3 Preserve a clean 0.1.0 reference and run the actual upgrade to the working version and back. Verify undo, original output and new writes after restart. Document evidence and rollback in `README.md`.

## 3. P0: Decide before compaction and verify before sending

- [x] 3.1 Separate reduction pressure from the full-input send check. Test 380k and 252k working budgets, smaller windows, larger output allowances, system updates, tools, arguments and images. Repeat both count fixtures after restart and model switch. Admit the verified 345k input, reject 472,500, and use a conservative bound or stop when no trustworthy count exists.
- [x] 3.2 Reject ineffective or oversized swaps without modifying the input state. Verify in `test/safety.test.ts` that selection terminates and only the useful fallback is committed.
- [x] 3.3 Replace the blanket threshold decline in `worker.ts` with a side-effect-free check before compaction. Include pending system text and the build-specific native output cap. On each target count summary and main calls separately: projection fits 0/1, only native fits 1/1, neither fits 0/0, failed or insufficient native summary 1/0. Test background execution separately from blocking execution, preserve manual compaction and limit real overflow recovery to one safe attempt.
- [x] 3.4 Recheck the rendered input, model and head before committing and dispatching. Inject oversized input, binding failure and commit races. For each unresolved failure assert zero main calls, zero new cuts, an actionable reason separate from the host status and one successful corrected request. Verify cancellation still works when recording the reason fails.
- [x] 3.5 Document the pressure and send rules, uncertainty, output reserve and cancellation remedies in `README.md`. Check examples against the Claude and GPT fixtures and show that the reserve is applied only once.

## 4. P0: Keep handoffs faithful

- [x] 4.1 Compare chapter ranges with transmitted excerpts in `src/coverage.ts`, `src/historian.ts` and `src/view.ts`. Test missing entries 1 and 2, truncated chapters, foreign branches and stale IDs as gaps.
- [x] 4.2 Inspect the final request with and without a working historian. Require the current goal, correction from port 7 to 8, unfinished test, notebook, sources and recoverable IDs for missing ranges.
- [x] 4.3 Test parallel, reordered, missing and synthetic results in `test/safety.test.ts` and Roam. Verify complete tool rounds, unresolved errors and current system instructions without orphan results.

## 5. P0: Repair and configure the historian

- [x] 5.1 Remove the per-cycle attempt, input and output limits in `src/diagnostics.ts` and `src/historian.ts`, including the related test in `test/historian.test.ts`. Keep the 120-second deadline, the window check and three attempts per run. With a controlled clock, verify that persistent failures across three handoffs and a restart respect the pause, that more than twelve successful chapters in an hour are allowed and that no source range is summarized twice.
- [x] 5.2 Simulate provider, validation and storage failures separately. Verify empty, truncated, stale and duplicate responses cannot extend coverage. Untrustworthy persisted state must pause paid work without blocking fallback.
- [x] 5.3 Compare the Inspector and `inspect` with the fake provider's call log in `test/pane.test.tsx` and integration fixtures. Verify candidates, starts, answers, commits, use, interval, model, consecutive failures, end of the pause and reported tokens. Exclude secret markers and raw text from display and storage.
- [x] 5.4 Run `test/cycle.test.ts` and `test/wiring.test.ts` against the integrated version. Observe a committed chapter in an answered request after restart. Do not count omitted chapters or cancelled requests.
- [x] 5.5 Set `historianStartRatio` to 0.5 in `src/policy.ts`. Verify the start at 190,000 and 126,000 tokens, no change to the main request before 90%, and the unchanged tool-output pruning ratios.
- [x] 5.6 Replace the implicit light model in `selectHistorianModels` with an ordered list per provider and accept the existing single value. Verify order, skipping of unavailable and undersized models, the pause after the last entry and zero calls to unlisted models. Without a list only the main model is called.
- [x] 5.7 Add the model order to the Pi Context settings page. First verify that the worker can read a stored per-place setting. Test saving, a restart and a model that is no longer offered.
- [x] 5.8 Document start, model order, pauses, the missing usage total and diagnostic interpretation in `README.md`. Verify zero extra calls and a working fallback with the historian disabled.
- [ ] 5.9 Only with explicit approval and a fixed cost ceiling, use synthetic data on the affected provider. Record the failure phase or confirmed use. Fix only demonstrated causes and retest. Without approval the live finding remains open.

## 6. P1: Recover the full original text

- [x] 6.1 Provide recovery fixtures. `test/recovery.test.ts` and `test/recovery-harness.test.ts` cover Unicode, long lines, range boundaries and bundled Code Mode output.
- [x] 6.2 Check `worker.ts` and `src/tools.ts` against both 16k and 22k requests. Pages of at most 15,000 content characters must reconstruct all 22,589 characters without stalls or incorrect continuation.
- [x] 6.3 Distinguish genuine history pages from unrelated text in `src/read.ts`. Test mixed, bundled and imitated results in Roam. Verify no truncation loop, filter bypass or access to a foreign branch.
- [x] 6.4 Document the continuation and page limit in `README.md` and follow the example through the final page in the test environment.

## 7. P2: Reduce by completed work step

Start groups 7 to 9 only after groups 1 to 6 pass, so failures can be traced to either the repairs or the new behavior.

- [x] 7.1 Add the range replacement record and its rendering in `src/view.ts` and `src/log.ts`, aligned to complete tool rounds. Verify an unfinished older step between two replaced steps, undo of one replacement and valid tool pairs.
- [x] 7.2 Add a tool that lets the main model mark steps as completed or reopened. Extend the chapter with the state of its steps. Verify that missing, invalid or conflicting state and a later user correction count as unfinished.
- [x] 7.3 Replace all eligible steps in one pass at 90%. Release the oldest uncertain spans at 95% with a label. Verify both thresholds for Claude and GPT, the protected current investigation and the five ruled-out causes in the long debugging fixture.

## 8. P2: Archive old chapters

- [x] 8.1 Keep the newest chapters within the 16,000-token budget and move older ones to the index. With 50 chapters of 1,800 tokens, verify the budget, the index limit and that every archived range is accounted for.
- [x] 8.2 Let `history_read` read a chapter by its ID. Verify the text, the source IDs, the page limit and rejection of chapters from another branch.

## 9. P2: Standing rules

- [x] 9.1 Add rule records and a tool to add and replace rules. Verify the required user message, rejection of rules from tool output, replacement on correction, the size limit without silent loss and the lifetime across compaction, restart and reset.
- [x] 9.2 Include the current list in every main request without changing the cached prefix while the list is unchanged. Verify this in the messages sent before and after an archive step.
- [x] 9.3 Add the list with add, edit and remove to the side pane for people who may edit the session. In `test/pane.test.tsx` verify that a user edit reaches the next request and that the model cannot reverse it without a later user message.
- [x] 9.4 Document work steps, the archive and rules in `README.md`.

## 10. Integration acceptance for 0.2.0

- [x] 10.1 Run `npm run check`, `npm test` and `npm run test:page` in isolation on a supported Node version. Record tool versions and failures. Repeat cancellation and compaction acceptance against the actual active build and the development dependency with the identifiers from 1.4. A matching version label alone is insufficient. Block release on unverified targets or unexplained failures.
- [x] 10.2 Exercise all three specs together in synthetic long sessions with a working, disabled and failing historian. Stop on silent loss, invalid tool sequences, an endless retry loop or known unsafe dispatch. Repeat 2.3 with step replacements, archived chapters and rules present, and verify the return to 0.1.0.

## Workflow follow-up

- Activate only with separate approval. Align manifest, package and changelog before publication. Inspect the first handoff and reload the saved source on regression.
- After 0.2.0, compare warm pruning using observed cache reads, writes and background usage. Estimated context reductions are not a cost balance.
- Optimize search only if measured latency warrants it. Preserve permissions and results without permanently duplicating raw history.
