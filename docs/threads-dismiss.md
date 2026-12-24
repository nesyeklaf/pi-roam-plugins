# Dismiss requests and interactive questions without replying

See [integration and verification](../compat/pi-roam/README.md) for runtime boundaries and [the Windows updater](../updater/README.md) for build selection. Neither depends on a worktree path.

## User contract

Dismiss hides one prompt for the signed-in person. It is not Decline, Withdraw, Answer, Grant, or Submit. It sends no message, wakes no agent, grants no access and never changes another person's view. Underlying requests remain open until resolved, withdrawn or expired. A blocked agent stays blocked. Keep Decline and the normal response actions available on restore. Do not silently hide future prompts or change a session's read, pinned, snoozed or settled state.

Expose a labeled, keyboard-accessible × on each actionable Inbox row, its detail pane, the native question/request card in the transcript, and each interactive GenUI question. The Inbox window close button continues to close the window. In Threads, × on Needs you dismisses the specific request if there is only one; for multiple requests show a list with individual × actions and an explicit Dismiss all for this session. Bulk dismissal captures visible IDs at click time. Include undo and a persistent Dismissed list with restore. Restore closed requests as history only. Collapse prompts in the transcript in place with a Show again action. Do not erase transcript content or submit drafts.

## GenUI replies are drafts, not messages

A reply-producing action inserts an editable draft in the native composer for that exact session, conversation and pane. Only a separate, explicit Send by the person may deliver it, even while the agent is busy. Dismiss does not insert or clear text. Inserting a draft does not mark a question answered, clear its controls, trigger Dismiss or advance an agent workflow. Native Ask responses and local interactions such as quiz navigation keep their existing semantics.

Use a normal, readable text block with the selected label and visible field names and values. Avoid raw JSON, internal IDs and protocol markers in the user's draft. Update action labels, prompt guidance and tests that currently assume `[genui-action]` is sent immediately. Preserve context for multiple questions and treat edited text as authoritative.

## Verified baseline and boundary

- Threads: `@dbachelder/pi-roam-threads` 0.6.0, MIT. `use-waiting.ts` reads `RequestInbox.actionablePage()` and keeps only the newest timestamp per session. `threads.tsx` uses that map for grouping and waking snoozed sessions; `session-row.tsx` renders Needs you. Filtering just the badge would leave grouping and wakeups wrong.
- Pi Roam build `35a7bfff`: `plugins/harness/request-tools.ts` raises Question, elevation and create-thing requests. `plugins/mcp/agent-tools.ts` raises MCP sign-in. Handle requests by ID, not a closed list of types. `src/things/request-contract.ts` exposes a separate count and actionable page. `plugins/coding/inbox-data.ts` reads both; `plugins/things/request-card.tsx` renders cards. `plugins/coding/inbox-declines.tsx` submits a decline after five seconds. Do not reuse this path.
- GenUI: `superdao.genui` 0.1.0 at `908adc5` in `T3-Venture-Labs-Limited/pi-roam-plugins`. `genui/web/conversation.ts` calls `send.submit`; `web/fences-hold.tsx` renders blocks. These blocks are not native requests. Preserve that distinction: no synthetic Inbox items or new Needs you badges for GenUI. The unrelated `needs-you/` directory is not the sidebar.

## Acceptance example

A session has two Ask requests and an interactive quiz. Dismiss the older Ask: the Inbox count falls from two to one and Needs you remains. Hide the quiz: no chat input and no count change. Dismiss the second Ask: the count reaches zero and the badge disappears. Reload: all three remain hidden only for this person. A new, identically worded Ask appears. Restore the first Ask without creating a turn.
