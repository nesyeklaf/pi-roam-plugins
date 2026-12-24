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

## When it shortens

The working budget is the smaller of a ceiling per model family (Claude 400,000 tokens, GPT 272,000, others 254,000) and the model's context window less a reserve of 20,000. The plugin does not change model settings.

| Step | Share of the budget | Claude, 400,000 window | GPT, 272,000 window |
| --- | ---: | ---: | ---: |
| Working budget | 100% | 380,000 | 252,000 |
| Historian starts to prepare chapters | 50% | 190,000 | 126,000 |
| Chapters replace the originals | 90% | 342,000 | 226,800 |
| Emergency handoff, with or without chapters | 95% | 361,000 | 239,400 |

- Tool results over 16,000 characters are shortened to about 8,000 plus a recovery hint. Repeated full reads can show only the changes.
- Old tool output becomes a one-line stub. This happens after the provider's cache has expired if at least 80,000 tokens are visible and 20,000 can be saved. With a warm cache it needs 65% of the budget and savings of 1.25 times the rest, or 85% and 30,000 tokens saved. Recent work, unresolved errors, and user and assistant messages stay.
- A handoff names what it leaves out: topic or files, and the entry range to read. The newest user message overrides older messages, notes and chapters.
- **Undo** restores one cut in the next request. Automatic cuts then pause until the request grows by 10% or reaches 95%. The historian keeps preparing chapters.

## Before a request is sent

The shares above rely on an estimate. A separate check decides whether a request may be sent. Its limit is the family ceiling, or the window less the larger of 20,000 tokens and the output the settings require. The reserve is subtracted once.

The check uses the provider's own count of the last request to this model, plus an upper estimate for everything added since. After a switch to another model there is no such count. Then it assumes one token per two bytes, which overestimates normal text. A long conversation can therefore be shortened after a model switch although it would have fit. Very dense text, such as random symbols, can still exceed the estimate; if the provider then rejects the request as too long, Roam may summarize and retry once.

If a request does not fit even after shortening, Pi Context first considers Roam's own summary, provided that summary request fits too. Otherwise it sends nothing. The conversation then shows the reason and what to do, for example to save a large log as a file so it can be read in parts. The original history stays available. Manual compaction is not affected.

## Historian

The historian summarizes older original entries in the background. **These are additional model calls that use your provider quota.** There is no hourly or token limit. The side pane shows the calls, the reported usage and the model.

- Without a model list it uses the session's main model. To use others, open the Pi Context settings and list up to three models per provider, in order. A model that is not listed is never called, and one that is not available is skipped. Only a person can change the list, not an agent. Changes apply without a restart.
- An attempt ends after 120 seconds. After three failed attempts in a row the historian pauses for two minutes. The pause doubles with each further failure, up to one hour, and survives a restart. The conversation continues with the emergency handoff.
- The side pane shows since when the totals count, why the historian is paused or off, and when a pause ends. A candidate is a range that could be summarized, not a call. A chapter counts as used only after a request that contains it was answered.

## Configuration

A model list in the Pi Context settings replaces the file's list for that provider. Optional file `~/.pi/agent/pi-context.json`, read when the session's worker starts. `src/policy.ts` lists all options. The keys of `modelByProvider` are `anthropic`, `openai` or a provider ID.

```json
{
  "historian": {
    "enabled": true,
    "modelByProvider": { "anthropic": ["claude-sonnet-5-6", "claude-haiku-4-5"] }
  }
}
```

Set `"enabled": false` to prevent all additional calls. If the file cannot be read or a list is invalid, the historian stays off and the side pane says so.

## Return to an earlier version

0.1.0 can reopen a session that this version worked in. Load the 0.1.0 source in Plugins under the same plugin and reload. Entries stay as they are. Cuts, undone cuts, chapters, handoffs, notes and original output remain usable; 0.1.0 ignores stop and historian records.

Before you switch:

1. **After a compaction, send one message first.** This version copies the notebook past a compaction when it handles the next request. Without that, 0.1.0 shows an empty notebook. Do not write to it: switch back, send a message and switch again.
2. **Check `pi-context.json`.** 0.1.0 drops a model *list* in `modelByProvider` and then picks models itself. Write a single model name, or set `"enabled": false`. If 0.1.0 cannot read the file, it uses its defaults, with the historian on.

0.1.0 again has no size check before sending, forgets the historian's failure pause on restart and loses the notebook at its next compaction.

To repeat the version change in a test harness with a scripted provider, give the script a copy of the 0.1.0 source. It runs the committed `HEAD` (or `--ref`); `--host` selects an installed Pi Roam build.

```sh
node scripts/version-change.mjs <0.1.0-source> [--host <build directory>] [--ref <git ref>]
```

## Install and develop

Install this directory as a local plugin source in Pi Roam. No runtime npm dependencies beyond Roam's own APIs. Tested on Pi Roam 1.11.0 (npm and build `main-35a7bfff`) with Node 26.15.1. For development, install the matching Roam release and dev dependencies (`npm install --ignore-scripts` where available), then `npm run check`, `npm test` and `npm run test:page`. The harness uses a faux provider; it does not require credentials. Apply source changes through Plugins. The original CLI extension and existing sessions are not imported.
