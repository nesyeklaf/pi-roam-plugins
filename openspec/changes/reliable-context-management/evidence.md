# Evidence

What was run, and what it does not prove. Commands run in `packages/context` on Windows with Node 26.15.1.

## Builds

| Build | Pi Roam and Durable | Harness fingerprint | Native summary output cap |
| --- | --- | --- | --- |
| npm (development) | 1.11.0 | `4c77f18c` | the smaller of 80% of the compaction reserve and the model's maximum |
| `main-35a7bfff` (active on 2026-12-24) | 1.11.0 | `72df2cff` | none set; the model's maximum, limited to its context |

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

## Full run

At the commit that last changed this section: `npm run check` clean, `npm test` 145 of 145 on npm 1.11.0 and on `main-35a7bfff`, `npm run test:page` 4 of 4.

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

`test/wiring.test.ts` compares the Inspector report with the scripted provider's own call log, including after a restart. A secret marker in a provider error and in a prompt does not appear in stored records or the report. `test/settings.test.ts` and `test/settings-page.test.tsx`: a stored order reaches the worker without a restart, only a person can change it, and an unreadable list turns the historian off. Not checked yet: the pages in a real browser.

**Reopened (5.7):** a second review of `eada972` replaced the listed model while the historian worked through a backlog. Three more calls still went to the removed model.

## 5.5 Early start

`test/policy.test.ts`: preparation starts at 190,000 tokens for Claude and 126,000 for GPT. The pruning and replacement thresholds are unchanged.

## 6.2 to 6.4 History recovery

`test/recovery.test.ts`, `test/recovery-harness.test.ts` and `test/fork.test.ts`, 10 of 10 on both builds. The harness test follows the `Continue` calls to the last page and rebuilds all 22,589 characters with requested sizes of 16,000, 22,000 and 2,000,000,000. Sibling forks, later parent entries and a new conversation cannot read each other.

Page headers now carry a digest, because any script that called `history_read` could exempt an imitated page from the filter. The digest is not secret: a script can compute it on purpose and gains at most one page of 15,000 characters. Not tested: a conversation of a subagent started by the subagents plugin.
