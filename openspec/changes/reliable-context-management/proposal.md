# Proposal

## Why

One long Claude session on Pi Context 0.1.0 had 530 model requests, 30 cuts and three emergency handoffs without a saved chapter. Version 0.2.0 must keep the current task recoverable when summarization fails and prevent the host from sending an unchecked original request.

## What Changes

- Separate the trigger for shortening context from the final send decision. Evaluate both the projected request and Roam's own summary request before declining native compaction. Recheck before dispatch. If no safe request fits, explicitly cancel the generation and show the reason and remedy.
- Reject ineffective chapter swaps. Identify gaps and retain the latest correction, unfinished work, sources and complete tool rounds.
- Start the historian at 50% of the working budget instead of 80%. Let the user order the historian models per provider. Set no hourly or token total; repeated failures pause it.
- Replace completed work steps with their summaries at 90%, including completed parts of an unfinished task. Keep the original when completion is uncertain, except in an emergency at 95%.
- Archive old chapters behind a short index. Keep the user's standing rules visible in every request and editable in the side pane.
- Distinguish candidates, calls, responses, saves and actual use in the Inspector. The cause of the live failure remains unverified.
- Preserve notes through native compaction, separate them on explicit reset and retain v2 compatibility for cuts and undo.
- Paginate oversized `history_read` requests without repeated truncation in Code Mode. Verify cancellation and compaction on the development and active Roam builds.

## Capabilities

### New Capabilities
- `context-projection`: Bounded requests, reduction by completed work step, safe handoffs and observable cancellation without rewriting history.
- `background-historian`: Early chapter preparation with user-ordered models, a pause after repeated failures and evidence of chapter use.
- `context-recovery`: Original text, archived chapters, standing rules, notes and reversible cuts across restarts.

### Modified Capabilities

None. The project has no main specifications yet.

## Impact

The change covers the existing `roamkit.context` worker hooks, projection, Durable records, historian, history tools and Inspector. Verify the partial implementation before replacing anything. Keep the current providers, model windows, 20,000-token reserve and warm-pruning rules. Defer cache tuning and a search index. Without a usage total, the historian can consume a noticeable share of the provider quota in long sessions; the user accepted this and the Inspector shows the usage. Live calls and production activation each require separate approval.
