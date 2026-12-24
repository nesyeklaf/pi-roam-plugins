# Evidence

What was run, and what it does not prove. Commands run in `packages/context` on Windows with Node 26.15.1.

## Builds

| Build | Pi Roam and Durable | Harness fingerprint | Native summary output cap |
| --- | --- | --- | --- |
| npm (development) | 1.11.0 | `4c77f18c` | the smaller of 80% of the compaction reserve and the model's maximum |
| `main-35a7bfff` (active until 2026-12-24) | 1.11.0 | `72df2cff` | none set; the model's maximum, limited to its context |
| `main-d4b13774a159-dismiss-56214fbf091f` (active since) | 1.11.0 | `72df2cff` | same as above |

Fingerprint: `cat generation.js compaction.js scheduler.js | sha256sum` in `pi-durable/dist/harness`, first 8 digits.

## 1.3 Baseline

`test/baseline.test.ts`. The 0.1.0 source, run from a temporary copy, applies no cut at 406,822 estimated tokens when the ineffective chapter exists and falls back without it. The current code falls back in both cases. The GPT control at 39,296 tokens stays unchanged. The cold count pairs are in `test/fixtures.ts`.

## 1.4 Stopping a request

`test/dispatch.test.ts`, 14 of 14 on both builds, counting requests at a scripted provider.

| Hook behavior | Main requests | Summary requests |
| --- | ---: | ---: |
| `beforeRequest` throws | 1 | 0 |
| `beforeCompact` throws | 1 | 1 |
| `beforeCompact` declines | 1 | 0 |
| Abort the task and wait for its abort signal | 0 | 0 |
| Next valid request after an abort | 1 | 0 |

Waiting for `abortTask` with a context that the abort does not cancel deadlocks the hook. If the abort itself fails, the hook holds the request until the user aborts it. Not proven: a restart while a request is held, and real providers.

## 10.1 Full run

Node 26.15.1, at `cd4c563`; later commits change the version number, the changelog, a comment and these notes.

| Build | `npm run check` | `npm test` | Page tests |
| --- | --- | ---: | ---: |
| npm 1.11.0 | clean | 226 of 226 | 8 of 8 (`npm run test:page`) |
| `main-d4b13774a159-dismiss-56214fbf091f` | not run | 226 of 226 | 5 of 5 (`scripts/active-pages.mjs`) |

This includes the cancellation tests from 1.4 and the compaction tests on both builds. Installing `packages/context` through the Plugins page works on an isolated test server of the active build.

One unexplained failure: during development, "no longer lists a step replacement once its step is reopened" failed once in a full run while other agents edited the folder that the test copies. The message was not kept. It did not return in 48 runs of that file under load or in any full run since.

## 2.2 Notebook

`test/durability.test.ts`: reading, writing and inspecting agree on one note after repeated native compaction, a restart and a reset.

## 2.3 Version change

`scripts/version-change.mjs` with commit `f6e6643` passes on both builds: 0.1.0, then this version, then 0.1.0 in one session. All old entries stay unchanged, undone cuts stay undone, and all 124 requests are valid. The 0.1.0 source is the local tag `pi-context-0.1.0-installed`.

Known limit: after a native compaction, 0.1.0 shows an empty notebook until this version has handled one more request. The README names this. Not tested: the 0.1.0 side pane and a real session store. Groups 7 to 9 add records, so 10.2 repeats this test.

## 3.1 and 3.3 to 3.5 Send check

`test/budget.test.ts` and `test/compaction.test.ts`, with a provider that counts requests.

| Blocking threshold case | Summary requests | Main requests |
| --- | ---: | ---: |
| Projection fits | 0 | 1 |
| Only the native summary fits | 1 | 1 |
| Neither fits | 0 | 0 |
| Summary fails or is not enough | 1 | 0 |

A real overflow gets at most one safe recovery. A stop shows its reason in the conversation and in the side pane; the model does not see it.

An independent review of `f6e6643` found that the check could admit 280,043 counted tokens against a limit of 252,000, and that a session with 50 screenshots stopped on every turn after a switch to GPT. Both cases are now tests. The provider's count stands unless a reduction followed it, and the forced reduction also covers images.

Limits: neither the host nor pi-ai offers an offline token count. Without a provider count the check assumes one token per two UTF-8 bytes, which very dense text can exceed. A hook cannot see the native summary cap, so both builds use the model's maximum output; npm caps lower, so a summary that would fit can be declined there. A restart during a failing summary loses its notice.

## 5.1, 5.2, 5.4 and 5.6 Historian

`test/historian.test.ts`, `test/policy.test.ts`, `test/wiring.test.ts` and `test/cycle.test.ts`. An independent review of commit `437baca` showed six paid calls across six restarts without a pause. The failure and the pause are now saved before each call. A run stops after three failed calls, unlisted models are never called, and an invalid configuration turns the historian off. Three cancelled calls in a row also start a pause. A failed save pauses at once, because repeating the call would be paid again.

Possible cause of the missing chapters in 0.1.0: it capped the output at 1,800 tokens, which on models that think also has to cover the thinking, and discarded truncated answers. This is unproven until task 5.9.

## 3.2 and 4.1 to 4.3 Handoffs

`test/safety.test.ts` and `test/handoff.test.ts`, 15 of 15, partly in the real harness, with a working and a failing historian. A chapter left out for size now counts as a gap. A gap names topics, files and the entry range. Known limit: without a historian, open work that only an older assistant message mentions appears only as a gap.

## 5.3 and 5.7 Inspector and model order

`test/wiring.test.ts` compares the Inspector report with the scripted provider's own call log, including after a restart. A secret marker in a provider error and in a prompt does not appear in stored records or the report. `test/settings.test.ts` and `test/settings-page.test.tsx`: a stored order reaches the worker without a restart, only a person can change it, and an unreadable list turns the historian off. Both pages were viewed in a real Chromium on an isolated test server of the active build, in English and German, narrow and wide. Two stop notices, two pause reasons and some cuts, such as a reopened step, were shown with made-up report data only.

A review of `eada972` found that the historian kept a removed model while it worked through a backlog. It now stops after the running call (`test/compaction.test.ts`). `scripts/active-pages.mjs` runs separate page tests in `test-active/` on the active build, which lacks the module that `test/*.test.tsx` needs: 5 of 5 pass.

## 5.5 Early start

`test/policy.test.ts`: preparation starts at 190,000 tokens for Claude and 126,000 for GPT. The pruning and replacement thresholds are unchanged.

## 6.2 to 6.4 History recovery

`test/recovery.test.ts`, `test/recovery-harness.test.ts` and `test/fork.test.ts`, 10 of 10 on both builds. The harness test follows the `Continue` calls to the last page and rebuilds all 22,589 characters with requested sizes of 16,000, 22,000 and 2,000,000,000. Sibling forks, later parent entries and a new conversation cannot read each other.

Page headers now carry a digest, because any script that called `history_read` could exempt an imitated page from the filter. The digest is not secret: a script can compute it on purpose and gains at most one page of 15,000 characters. Not tested: a conversation of a subagent started by the subagents plugin.

## 7 Reduction by work step

`test/steps.test.ts` and `test/safety.test.ts`. An independent review rejected five earlier states and approved the working tree that became `d7e3027`. Cases it found, all tests now: a reopened step stayed hidden; an open fourth step was missing from the index; steps were replaced so often that the provider's cache was rebuilt 176 times in 600 simulated rounds (36 with the final minimum saving and release target); and reopening an old step led to a handoff from 352,283 to 67,466 tokens.

Limits: a step that is wrongly reported as finished and that nobody contradicts is replaced. With a 32,000-token window and large instructions, some requests still stop because even the smallest handoff does not fit.

## 8 and 9 Archive and standing rules

An independent review approved the archive, reading a chapter by ID and the standing rules, the rules at `61d648c`. Tests: `test/archive.test.ts`, `test/rules.test.ts`, `test/pane-access.test.ts`, `test/pane.test.tsx`. Earlier versions of the rules accepted text from a mentioned file, a widget script and another plugin as the user's words, and let a queued message override a later change in the side pane. Both are now tests.

Limits: Pi Context cannot check that a rule means the same as the cited message; the side pane shows an excerpt. Text of a prompt template counts as typed. Whether a real model uses the `rules` and `step` tools well is not known.

## 10.2 Long sessions and version change

`scripts/long-session.mjs`, 600 rounds and a check after each of the 714 main requests, at `2a7d024` on both builds with the same numbers. Peak is the largest request relative to its limit. Each session stops once, on purpose, at a message of 1.5 million characters.

| Model and historian | Peak | Historian calls | Cache rebuilds |
| --- | ---: | ---: | ---: |
| Claude, working | 0.894 | 48 | 16 |
| Claude, disabled | 0.950 | 0 | 18 |
| Claude, failing | 0.950 | 3 | 18 |
| GPT, working | 0.899 | 51 | 24 |
| GPT, disabled | 0.944 | 0 | 28 |
| GPT, failing | 0.944 | 3 | 28 |

Six mutations (size check, gaps, rules, tool pairs, goal, stop reason) each make the script fail. `scripts/version-change.mjs` passes on both builds with manifest versions 0.1.0 and 0.2.0, including step replacements, archived chapters and rules.

Known defect, cost only: when old tool output is shortened, an outdated rules list before it is removed too. The provider then reprocesses 10,000 to 99,000 more estimated tokens in that request (four cases). Nothing is lost.

Not proven: real providers and their token counts.

## 5.9 Live run, open

0.2.0 has been active on the user's installation since 2026-12-24. The user approved a bounded run and then chose to test in daily use.

- The run with invented data used 8 requests and stayed at about 58,000 tokens, so the historian did not start.
- In a real session, `claude-opus-5-6` made 14 historian calls and saved 14 chapters without a failure. Each answer used 2,407 to 2,992 output tokens. 0.1.0 allowed 1,800 and rejected answers that were cut off, which probably explains its missing chapters. This is not proven, because the prompt changed too.
- The run showed that a step reported as finished without entry IDs could silently close another open step. Fixed in `b5959e4`; 238 of 238 tests pass on the active build.

Still to see: a saved chapter replacing originals in a real request, from 90%. Known limits: a very long turn with a single late "open" report and no chapters can cause a handoff, and `step` can refuse a report while another step is open.

## Plugin ID

The plugin ID is `roamkit.context` since the release preparation. Entries of an earlier ID stay readable through `formerPluginIds` in the settings file (`test/names.test.ts`). The version change from 0.1.0 above was tested before this, with one shared ID; `scripts/version-change.mjs` is removed, because 0.1.0 was never published. A build with another ID does not see entries written under the new one.
