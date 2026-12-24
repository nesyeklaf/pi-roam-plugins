# Pi Context

Native Roam port of [nesyeklaf/pi-context v2.1](https://github.com/nesyeklaf/pi-context/tree/98942ed). The worker projects a shorter request before inference. It never rewrites the transcript or uses Pi's handoff tool. Disable the plugin to return to the native view. Roam's own `pi.context` can stay on.

## Use

- Open **+ → Pi Context** in the session side area (Editor). Refresh for the latest estimate, model, usage split, calibration, chapter and notebook counts, cuts and newest 50 hidden IDs. **Undo** restores one cut on the next request. Automatic cuts pause after undo until 10% growth or 95% pressure. The pane replaces the CLI `/context` and `/context undo` commands. Roam's built-in figures can differ from this request estimate.
- Under **Settings → Agent tools → Pi Context**, enable or disable individual tools per place. These switches do not disable the automatic worker projection. To turn that off use **Plugins → Pi Context**.
- Code Mode: `api("roamkit__context__tools")`. `history_search({ query, role?, limit? })` searches the calling conversation's branch, including tool text. `history_read({ entryId, startLine?, endLine?, startColumn?, maxChars? })` returns original text. `notebook({ action: "read" | "write" | "append", content? })` keeps 4096 UTF-8 bytes by default. `inspect({})` returns the report as JSON text. No raw thinking, system instructions, image bytes or other conversations are returned. The plugin's history tools can expose tool inputs, outputs and expanded mentions, unlike Roam's built-in history search. Turn them off where this is unwanted.

### Read a long entry

One `history_read` page holds at most 15,000 characters. A larger `maxChars` is reduced to that limit. If text remains, the page ends with the exact next call:

```text
[entry 412, bash, lines 1-180 of 420, 14962 chars, sha 1f0c9a7be2d4]
...
[240 lines remain. Continue: history_read entryId=412 startLine=181]
```

Repeat with the named arguments until a page has no `Continue` line. Join the contents without a separator, or with a line break when the next page starts at a new line. The result equals the original. If you set `endLine`, every continuation stays inside that range. The output filter keeps these pages whole, including inside a Code Mode result. The `sha` value lets the filter distinguish a real page from text that imitates one.

## Policy

The working budget is `min(family ceiling, model context window − 20,000)`. Ceilings: Claude 400,000, GPT 272,000, others 254,000. Family recognition uses model IDs, including on Radius. **A configured 400k or 272k window therefore gives a 380k or 252k budget.** This does not change model definitions. Usage estimates learn from input and cache tokens per conversation and model. The initial estimate is 0.28 tokens per character.

- Results over 16,000 characters are shortened to about 8,000 characters plus a recovery hint. Repeated full reads can show deltas against visible reads. Nested Code Mode calls are tracked when recorded by Roam.
- Old tool output can become stubs. The recent tail (30k tokens or two user turns, with a 60k cap), unresolved errors, user and assistant messages are protected in this step. Cold cache: at least 80k visible and 20k saved. Warm: 65% and savings ≥ 1.25 × remainder, or 85% and 30k saved.
- At 80% after pruning, the **historian makes additional, potentially billable calls** to the same Roam provider using a light model if present in the worker's catalog, otherwise the selected model. It summarizes original entries, not earlier summaries. At 90% it can swap covered history for a handoff containing pinned user messages, notebook, file lists and chapters. At 95% it can proceed without waiting. These are request projections, not native resets.
- Durable records are scoped to a conversation and its inherited prefix. A native reset or compaction starts a fresh projection epoch. Manual compaction and real overflow recovery remain available. On sufficiently large windows the plugin declines pre-request threshold compaction in favor of its own gates. A worker restart loses in-flight jobs, calibration and cache warmth but retains committed cuts, undos, chapters and notes.

## Configuration

Optional local `~/.pi/agent/pi-context.json`, read at worker initialization. The original options in `src/policy.ts` apply. Example to prevent extra model calls:

```json
{ "historian": { "enabled": false } }
```

## Install and develop

Install this directory as a local plugin source in Pi Roam. No runtime npm dependencies beyond Roam's own APIs. Tested on Pi Roam 1.10.0, Node 26.15.1. For development, install the matching Roam release and dev dependencies (`npm install --ignore-scripts` where available), then `npm run check`, `npm test` and `npm run test:page`. The harness uses a faux provider; it does not require credentials. Apply source changes through Plugins. The original CLI extension and existing sessions are not imported.
