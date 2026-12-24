# Pi Context

Keeps long Pi Roam sessions within the model's context window. Pi Context shortens old tool output and finished work in each request, keeps your standing rules visible and leaves the saved conversation unchanged. You can undo every cut.

<a href="https://github.com/nesyeklaf/pi-roam-plugins/tree/main/packages/context"><img width="360" alt="The Pi Context side pane with a standing rule, historian usage and cuts in a synthetic session" src="https://raw.githubusercontent.com/nesyeklaf/pi-roam-plugins/main/packages/context/assets/screenshot.png"></a>

**The historian makes additional model calls that use your provider quota.** It is on by default and starts at 50% of the working budget. See [Historian](#historian) to turn it off.

## Install

From the repository root:

```sh
pi-roam plugin install ./packages/context
```

Not yet published to npm. After the first release:

```sh
pi-roam plugin install npm:@nesyeklaf/pi-roam-context
```

## Updates

For local sources, update the checkout and run `pi-roam apply`. For npm sources, use `pi-roam plugin update npm:@nesyeklaf/pi-roam-context`. To go back to 0.1.0, see [Return to an earlier version](#return-to-an-earlier-version).

## Compatibility

Requires Pi Roam 1.11.0 or a compatible 1.x release. Tested with 1.11.0 and Node 26.15.1. Roam's own `pi.context` plugin can stay on. The original CLI extension and its sessions are not imported.

## Usage

- Open **+ → Pi Context** in the session side area (Editor). Refresh for the latest estimate, model, usage split, calibration, standing rules, chapter and notebook counts, archived chapters, cuts and newest 50 hidden IDs. **Undo** restores one cut on the next request. Automatic cuts pause after undo until 10% growth or 95% pressure. The pane replaces the CLI `/context` and `/context undo` commands. Roam's built-in figures can differ from this request estimate.
- Under **Settings → Agent tools → Pi Context**, enable or disable individual tools per place. These switches do not disable the automatic worker projection. To turn that off use **Plugins → Pi Context**.
- Code Mode: `api("roamkit__context__tools")`. `history_search({ query, role?, limit? })` searches the calling conversation's branch, including tool text. `history_read({ entryId, startLine?, endLine?, startColumn?, maxChars? })` returns original text, or a chapter if given its ID. `rules({ source, text?, replaces? })` and `step({ title, state, from?, to?, correction? })` are described below. `notebook({ action: "read" | "write" | "append", content? })` keeps 4096 UTF-8 bytes by default. `inspect({})` returns the report as JSON text. No raw thinking, system instructions, image bytes or other conversations are returned. The plugin's history tools can expose tool inputs, outputs and expanded mentions, unlike Roam's built-in history search. Turn them off where this is unwanted.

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
| Chapters replace finished steps | 90% | 342,000 | 226,800 |
| Uncertain steps are shortened too, or one handoff replaces the older part | 95% | 361,000 | 239,400 |

- Tool results over 16,000 characters are shortened to about 8,000 plus a recovery hint. Repeated full reads can show only the changes.
- Old tool output becomes a one-line stub. This happens after the provider's cache has expired if at least 80,000 tokens are visible and 20,000 can be saved. With a warm cache it needs 65% of the budget and savings of 1.25 times the rest, or 85% and 30,000 tokens saved. Recent work, unresolved errors, and user and assistant messages stay.
- Finished steps are replaced as described in [Work steps](#work-steps).
- A handoff names what it leaves out: topic or files, and the entry range to read. The newest user message overrides older messages, notes and chapters.
- **Undo** restores one cut in the next request. Automatic cuts then pause until the request grows by 10% or reaches 95%. The historian keeps preparing chapters.

## Work steps

Pi Context shortens by finished work, not by age alone. The historian divides older work into steps and reports whether each one is finished. The main model can report the same with the `step` tool. A step counts as finished only if one of them says so and neither contradicts it.

Example: Claude has ruled out five causes of a bug and is looking at the sixth. At 90% the request keeps a summary of the five causes with the reasons, and the original entries of the sixth.

- **From 90%**, saved chapters replace finished steps if that saves at least 10% of the budget. Unfinished and uncertain steps stay in the original.
- **From 95%**, the oldest uncertain steps are shortened too, with a label and their entry range, until the request is at 75%. The current investigation stays.
- **Without any step report**, for example with the historian off, nothing is replaced before 95%. Then one handoff replaces the older part.
- If you question a finished step, the model should reopen it. Its original entries return if the request then stays below 95%; otherwise the summary stays, marked as reopened, with the entries to read. If a step is wrongly reported as finished and nobody contradicts it, Pi Context cannot detect that. Use **Undo** in the side pane.

### Archive

The newest chapters stay in the request, up to 16,000 tokens. Each older one becomes a line in an index with its topic, chapter ID and entry range. Open steps are named there. The index holds at most 4,000 tokens; after that the oldest lines merge into one that points to `history_search`. Both limits are smaller in small context windows. `history_read` with a chapter ID returns the chapter, and with an entry ID the original.

## Standing rules

A standing rule is an instruction you gave for the whole conversation, for example "Never commit without my approval". The current list is part of every request, also after the message it came from has been shortened.

- The model adds or replaces rules with the `rules` tool and must cite one of your messages. Text from tools, files, scripts and other agents is not accepted as a source. Pi Context cannot check whether a rule has the same meaning as your message, so the side pane shows an excerpt of the message next to it.
- In the side pane, people who may edit the session can add, change and remove rules. Others can read them. After you change the list there, the model can add, change or restore rules only from a message you wrote afterwards.
- The list holds up to 2,000 tokens. If it is full, a new rule is rejected and the conversation says so. No rule is dropped.
- The text of a prompt template you call counts as your message. The excerpt shows it.
- If you edit an older message, the new branch starts with the rules from that point. Later changes are missing there.
- Rules survive a restart and a compaction. A reset of the conversation ends them.

The `rules` and `step` tools have no switch of their own.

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

0.1.0 can reopen a session that this version worked in. Load the 0.1.0 source in Plugins under the same plugin and reload. Entries stay as they are. Cuts, undone cuts, chapters, handoffs, notes and original output remain usable; 0.1.0 ignores stop and historian records. It also ignores step records, step replacements and standing rules, including rules you added in the side pane: it shows the original entries of replaced steps and does not send your rules. They are back when you return to this version.

Before you switch:

1. **After a compaction, send one message first.** This version copies the notebook past a compaction when it handles the next request. Without that, 0.1.0 shows an empty notebook. Do not write to it: switch back, send a message and switch again.
2. **Check `pi-context.json`.** 0.1.0 drops a model *list* in `modelByProvider` and then picks models itself. Write a single model name, or set `"enabled": false`. If 0.1.0 cannot read the file, it uses its defaults, with the historian on.

0.1.0 again has no size check before sending, forgets the historian's failure pause on restart and loses the notebook at its next compaction.

## Permissions and privacy

- The main request and the historian's requests go to model providers you have set up. The historian sends older messages and tool output of the conversation to the session's provider.
- Chapters, notes, rules and cuts are stored in the session. The plugin does not delete or rewrite the original entries.
- People who may edit the session can change rules and undo cuts in the side pane. Others see it read-only. Agents cannot change the historian's model list.
- `history_search` and `history_read` cover only the calling conversation's branch. They can return tool inputs, outputs and expanded mentions.

## Limits

- Tests use scripted providers. One real session with a Claude model saved 14 chapters. A saved chapter replacing originals in a real request has not been observed yet.
- A step that is wrongly reported as finished, and that nobody contradicts, is shortened. Its original stays available.
- Pi Context cannot check whether a rule has the same meaning as the message it cites. Compare it with the excerpt in the side pane.
- A very long turn with one late report of an open step, and no chapters yet, can cause a large cut.
- With small context windows and large instructions, even the smallest request may not fit. Pi Context then stops and shows the reason.

## Development

From a [source checkout](https://github.com/nesyeklaf/pi-roam-plugins), run from the repository root:

```sh
npm ci --ignore-scripts
npm run check --workspace @nesyeklaf/pi-roam-context
npm test --workspace @nesyeklaf/pi-roam-context
```

The tests use a scripted provider and need no credentials. Run the commands below in `packages/context`.

To repeat the version change in a test harness with a scripted provider, give the script a copy of the 0.1.0 source. It runs the committed `HEAD` (or `--ref`); `--host` selects an installed Pi Roam build.

```sh
node scripts/version-change.mjs <0.1.0-source> [--host <build directory>] [--ref <git ref>]
```

`scripts/long-session.mjs` runs 600 rounds with a scripted provider and checks every main request:

```sh
node scripts/long-session.mjs <claude|gpt>-<working|disabled|failing> [--host <build directory>] [--ref <git ref>]
```

[Contributing](https://github.com/nesyeklaf/pi-roam-plugins/blob/main/CONTRIBUTING.md) · [Security](https://github.com/nesyeklaf/pi-roam-plugins/blob/main/SECURITY.md)

## Credits

Pi Roam port of [nesyeklaf/pi-context v2.1](https://github.com/nesyeklaf/pi-context/tree/98942ed) by nesyeklaf.

## License

[MIT](https://github.com/nesyeklaf/pi-roam-plugins/blob/main/packages/context/LICENSE).
