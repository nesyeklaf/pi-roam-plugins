# Fork from here

`roamkit.fork` · Start a separate, private session at a message in the main conversation. Tested with Pi Roam 1.10.0 and 1.11.0 on Windows.

## Use

1. [Install the plugin](../README.md#install) as a Pi owner and open a session. Wait until Pi has finished and the queue is empty.
2. Select the split icon **Fork from here** (German: **Ab hier verzweigen**) beneath one of your prompts or beside a finished answer’s copy and quote actions.
3. Continue in **Fork of …**. The original session stays in the sidebar with its full history.

The split is **after** the selected message:

- **Your prompt** → the prompt is the last message. Pi does not answer again until you send something. To replace a prompt, fork at the preceding reply and type the replacement.
- **Pi’s reply** → the answer is the last message. Ask a different follow-up without repeating the exchange.

## What carries over

The new session inherits the selected history, including prior tool results and context compaction boundaries, and uses the current model and working folder. The plugin does not clone files, undo tool effects, or create a Git worktree. Links to files and other resources still refer to the originals.

Subagents, other branches, drafts, queued work, usage totals, sharing permissions, and session-local settings or objects are not cloned. A fork starts private, even if the original was shared. Review the copied history before sharing it: earlier tool results and expanded mentions may contain private information.

## Limits

- Only Pi owners can fork. The action is for the main conversation, not streaming text, intermediate tool calls, or subagent transcripts.
- The selected history must fit in 64 MiB. If a transfer cannot be confirmed, check whether a new session already exists before retrying.
- The UI uses Roam’s transcript scroll anchors because there is no shared action slot for both authors. Changes to Roam’s markup or custom transcript renderers can hide the buttons. The browser test covers both click paths.
