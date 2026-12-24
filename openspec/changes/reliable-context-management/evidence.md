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

## 5.1, 5.5 and 5.6 Historian

`test/historian.test.ts`, `test/policy.test.ts` and `test/wiring.test.ts`, 23 of 23 with the engine integrated. Without a model list the only model gets one call per run, so one failure starts the two-minute pause.

Possible cause of the missing chapters in 0.1.0: it capped the output at 1,800 tokens, which on adaptive Claude models also has to cover thinking, and discarded truncated answers. A test of the real request builder shows the cap. Whether this caused the observed failure is unproven until task 5.9.

## 6.2 to 6.4 History recovery

`test/recovery.test.ts`, `test/recovery-harness.test.ts` and `test/fork.test.ts`, 10 of 10 on both builds. The harness test follows the `Continue` calls to the last page and rebuilds all 22,589 characters with requested sizes of 16,000, 22,000 and 2,000,000,000. Sibling forks, later parent entries and a new conversation cannot read each other.

Page headers now carry a digest, because any script that called `history_read` could exempt an imitated page from the filter. The digest is not secret: a script can compute it on purpose and gains at most one page of 15,000 characters. Not tested: a conversation of a subagent started by the subagents plugin.
