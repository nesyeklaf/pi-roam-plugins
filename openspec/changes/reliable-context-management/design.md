# Design

## Context

The 0.1.0 replay found 87 opportunities to start a historian job. It did not establish the number of calls or explain the missing chapters. A simulated provider saved chapters. The ineffective swap and missing prefix were synthetic counterexamples, not observed production incidents.

The development copy still declares 0.1.0. It already contains coverage checks, projection changes, historian reservations, diagnostics, notebook recovery and read pagination. `worker.ts` still declines automatic compaction based on window size relative to the protected tail. `src/engine.ts` can return without a replacement after a failed cut commit. The host can then send the original messages.

## Goals / Non-Goals

Use one side-effect-free assessment for early planning and final dispatch. Keep generation independent of historian availability. Preserve the transcript, source references and v2 compatibility. Do not change model settings, warm-cache policy, providers or search architecture.

## Decisions

### 1. Separate reduction pressure from send eligibility

The working budget `W` remains the smaller of the configured family ceiling and the nonnegative model window less 20,000 tokens. A 400,000-token Claude window gives 380,000; a 272,000-token GPT window gives 252,000. Policy ratios apply to `W`: chapter preparation at 50%, step replacement at 90% and emergency reduction at 95%. That is 190,000, 342,000 and 361,000 tokens for Claude, and 126,000, 226,800 and 239,400 for GPT. The tool-output pruning ratios stay unchanged. Crossing a pressure threshold or an initial estimate above `W` requests reduction, not cancellation.

Compute the final input limit `S` as the smaller of the family ceiling and the nonnegative window less the larger of 20,000 and the required output allowance. Do not subtract the reserve twice. `S` can equal `W`; the pressure thresholds and the final dispatch test still differ. Never spend the reserve to compensate for an uncertain count.

Assess the rendered messages, system updates, tool definitions and arguments, results, images and handoff. Prefer a trustworthy model-specific count of this exact input, otherwise use a calibrated estimate for this model with allowances for unobserved components. At cold start or after a switch, 0.28 tokens per character is only a planning estimate. Require an independent conservative bound or a trustworthy count before admitting an uncertain candidate. Unknown is not a pass. If no bounded option fits, stop. Record the count source. Do not treat actual provider usage as knowable before sending.

For synthetic tests inject independent counts: an initial 386,400 estimate with a verified 345,000 total can pass a 380,000 limit. An estimate of 378,000 with a verified 472,500 total cannot. Without new evidence, those examples cannot be distinguished reliably by character count alone. Test unavailable counts too. If an admitted estimate still causes a real overflow, allow at most one safe native recovery, then stop on failure or repeated overflow.

### 2. Decide before declining native compaction

`beforeCompact` runs before `beforeRequest`. The host need not retry the threshold check after a decline. Assess the current projection and the host's own unprojected summary input separately, without committing cuts. Include pending system text not yet recorded in a blocking run. Use the actual host's summary output cap when exposed, otherwise the summary model's maximum output. Unknown limits cannot establish a fit. Determine blocking versus background execution from live state, not the shared `threshold` reason alone.

| Blocking threshold case | Decision | Summary calls | Main calls |
| --- | --- | ---: | ---: |
| Projection fits | Decline automatic summary, validate again before dispatch | 0 | 1 |
| Only native summary fits and its result fits | Allow summary and recheck the committed result | 1 | 1 |
| Neither fits | Decline unsafe summary, explicitly abort if still unsafe | 0 | 0 |
| Native summary fails or still leaves no safe request | Surface the failure, do not send the original | 1 | 0 |

These counts assume a stable snapshot and exclude historian calls. A background summary does not reduce the current request until it commits. Evaluate the current head independently and never wait indefinitely. Preserve manual compaction and real overflow recovery. Do not substitute a native head reset for a reversible cut or globally disable compaction.

### 3. Verify cancellation, not just hook control flow

The isolated 1.10.0 probe observed one provider call after a thrown hook exception. Explicit cancellation with `abortTask` and observation of the abort signal produced zero calls, but the host reported only `aborted`. Reproduce the result on the actual build before relying on it.

Re-evaluate after a model or head change. If binding, estimation or commit fails, never return an unchecked original. Stage only effective cuts. Validate before committing and check the same snapshot at dispatch. On failure, record a sanitized reason and action separately from the host status, request cancellation of the current generation, observe its abort signal and exit through the host's cancelled path. Never join the current task from its own non-cancellable hook. A diagnostic write failure must not bypass cancellation. If the host cannot enforce this, block release rather than treating an exception or `decline` as a stop.

### 4. Preserve continuity independently of coverage

Evaluate existing pruning, a useful chapter swap and then an emergency handoff from the same pre-swap state. Reject non-shrinking candidates and incomplete tool rounds. Limit passes. Map chapter ranges in branch order, not by maximum ID. Only transmitted ranges count. Label missing ranges with source IDs. Prioritize the latest correction, open work, notebook and bounded quotes over an unsupported summary. Preserve system changes and pair parallel calls with their real or synthetic results. Never rewrite the transcript.

### 5. Limit failures, not historian usage

The user declined hourly and token totals because the historian should finish its work. Remove the per-cycle limits on attempts, input and output in `resolveHistorianLimits`. Keep one active job per conversation, the 120-second deadline, the input check against each model's window and at most three attempts per run. Three consecutive failed attempts end the run and start a pause. The existing pause is two minutes, doubles with each further failed run and stops growing at one hour. A success clears it. Persist it, so a restart cannot skip it.

Each source range produces at most one chapter, so successful work is bounded by the length of the history. Record an attempt before the provider call and reconcile its reported usage once. Never retry the provider because storage failed. If the persisted state cannot be trusted, pause paid work and keep emergency reduction available. Discard results that arrive after a model, branch or head change.

Models come from an ordered list per provider, editable in the Pi Context settings. Accept the current single `modelByProvider` value as a list with one entry. Skip a model that is unavailable or too small and try the next. Never call a model outside the list. A list holds at most three models and repeats until three attempts have failed, then pause. Save the failure and the pause before each call and clear them on success, so a restart during a call cannot skip the pause. Without a list, use the session's main model only and drop the implicit light-model choice. Verify that a worker can read the stored setting; the configuration file remains the fallback.

Track candidates, starts, valid responses, commits and answered requests containing a chapter separately. Show totals of reported usage, the model used, consecutive failures and the end of a pause. Retain only bounded, allowlisted metadata. Never include raw provider errors, prompts or secrets.

### 6. Replace completed work steps

The current handoff replaces everything before one entry. It cannot keep an old unfinished step while replacing newer finished ones. Add a range replacement that maps a span of entries to a committed chapter, aligned to complete tool rounds. Write it as a new record kind. The 0.1.0 reader selects records by exact kind, so it should ignore the new one and show the original entries; task 2.3 verifies this.

The main model can mark a step as completed or reopened through a tool. The historian also reports the state of the steps in its chapter. A step counts as completed if either says so and neither contradicts it. A later user correction reopens it. Missing, invalid or conflicting state means unfinished. The same rule applies to completed parts of an unfinished task. The active investigation and the protected recent tail always stay in the original.

At 90%, replace all eligible steps with committed chapters in one pass to avoid repeated cache rebuilds. A reopened step returns to its original entries, whether it was replaced or released. If that would reach 95%, its chapter stays with a label and the entry range; reopening alone never triggers a handoff. At 95%, a reopened step leaves after all other uncertain spans, because the user has just asked about it.

There is no target size for completed steps, but a pass below 95% must save at least 10% of the working budget. Without this minimum, a simulation of 600 rounds with every second step open rebuilt the cached prefix 176 times for Claude; with it and the release target below, 38 times. At 95%, oldest uncertain spans become eligible too, with a visible label, until the request is at 75%. Stopping just under 95% would repeat the release on almost every request. If no chapter exists, use the grounded excerpts from decision 4. If a session has no step reports at all, skip this release and use the handoff at 95%: every span would be uncertain, so releasing them one by one would only repeat the cache rebuild. Such a session stays unreduced between 90% and 95%. A chapter that covers a finished and an open step replaces only the entries of the finished one.

### 7. Archive chapters and keep rules visible

Keep the newest chapters in full within the existing 16,000-token chapter budget. Older chapters leave the request and appear as one index line with topic, chapter ID and entry range. `history_read` must accept a chapter ID. Never summarize chapters again. Bound the index at 4,000 tokens by default; beyond that, merge the oldest lines into one range that points to `history_search`.

Store standing rules as separate records with an ID, text, source entry and author. The model adds or replaces rules through a tool and must cite a user message from the current branch. Only text a person typed counts as a source, never a mentioned file, a script or an entry of another plugin. After the user changes the list in the side pane, the model must cite a message written after that change, for new rules too: a contradicting old message would otherwise undo the change. This also rejects unrelated older instructions, so the model then asks the user. The plugin cannot check whether a rule matches the meaning of its source; the side pane shows an excerpt of the cited message instead. The user edits the list in the side pane. Append a changed list at the point of change and fold it into the next replacement, so an unchanged list does not break the cached prefix. The list is limited to 2,000 tokens by default. When it is full, reject the addition and tell the user; never drop a rule silently. Rules follow the notebook's lifetime: they survive native compaction and end at an explicit reset.

### 8. Reuse pagination and v2 records

Cap positive history page requests at 15,000 characters, preserve line and column ranges, and protect only proven returned pages in mixed Code Mode output. Link missing pieces back to reconstructable content. Carry the last notebook state once across native compaction, never across explicit reset. Leave old cuts scoped to their original head. Keep diagnostics separate from existing v2 records. Test actual versions as well as simulated readers.

## Risks / Trade-offs

- Estimates can reject a valid input. A verified full count can override a rough estimate. A replay alone cannot prove provider billing or exact tokenization.
- Roam version labels can hide different summary behavior. Test the development build and the active installation, recording build ID, Durable version and code fingerprint, Node version and summary cap behavior. The review distinguished `npm-1.11.0` from `main-35a7bfff`. Since 2026-12-24 the active build is `main-d4b13774a159-dismiss-56214fbf091f`. Recheck which build is active at acceptance time.
- Without a usage total, long sessions can spend much of the provider quota on chapters, and an earlier start prepares chapters that a short session never uses. Show the usage in the Inspector.
- A wrongly completed step hides details that are still needed. Prefer the original on doubt, cite entry IDs and keep undo per replacement.
- The model can miss a rule or misread one. Show the list to the user and require a source message.
- One release carries both repairs and new behavior. Build and verify the repairs first (task groups 1 to 6), then the new behavior (groups 7 to 9), so a failure can be traced to one of them.
- Limit diagnostic writes and exclude them from model input.

## Migration Plan

1. Preserve a clean 0.1.0 rollback source. Use synthetic fixtures only. Establish dispatch and abort behavior on both builds first.
2. Verify with a working, disabled and failing historian. Run actual 0.1.0 to 0.2.0 and back with restart, notebook, new cuts, undo and original recovery. Block release on silent loss, unchecked dispatch, an endless retry loop or an unverified abort.
3. Only with separate approval and a fixed cost limit, test the affected provider with synthetic data. Report the exact failure phase or confirmed use. Without that evidence the live issue stays open.
4. After separate activation approval, reload the tested version and check the Inspector and first handoff. On regression reload the saved source without deleting sessions or rewriting the database. Disable background work via `historian.enabled` if necessary.
