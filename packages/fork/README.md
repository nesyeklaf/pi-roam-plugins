# Fork from here

Start a private session after one of your prompts or a finished reply. The original conversation keeps its full history.

![Fork from here beside a message in the main conversation](https://raw.githubusercontent.com/nesyeklaf/pi-roam-plugins/main/packages/fork/assets/screenshot.png)

## Install

**Not yet published to npm.** Install as a Pi owner with Pi Roam running. Choose one source for `roamkit.fork`; no other package from this repository is required.

**Local checkout:** Run the install command from the repository root. Keep the checkout in place: Pi Roam loads the folder directly. For an existing installation under the old layout, use the [migration guide](https://github.com/nesyeklaf/pi-roam-plugins/blob/main/docs/migration.md) instead.

```sh
git clone https://github.com/nesyeklaf/pi-roam-plugins.git
cd pi-roam-plugins
pi-roam plugin install ./packages/fork
```

**npm (pending publication):** After the first release, no checkout is needed:

```sh
pi-roam plugin install npm:@nesyeklaf/pi-roam-fork
```

## Updates

- **Local:** Run `git pull --ff-only` from the checkout root, then `pi-roam apply`. If dependencies changed, run `npm ci --ignore-scripts` before applying. Review other pending plugin changes first.
- **npm:** After publication, run `pi-roam plugin update npm:@nesyeklaf/pi-roam-fork`. See the [changelog](https://github.com/nesyeklaf/pi-roam-plugins/blob/main/packages/fork/CHANGELOG.md).

## Compatibility

Tested with Pi Roam 1.11.0 on Windows. Supported range: `^1.11.0`. Requires the built-in plugins `pi.harness`, `pi.sessions` and `pi.transcript`.

## Usage

1. Wait until Pi finishes and the queue is empty.
2. Select the split icon **Fork from here** (German: **Ab hier verzweigen**) beneath your prompt or beside the copy and quote actions on Pi’s reply.
3. Continue in **Fork of …**. The selected message is included. Later turns stay in the original.

```text
You: How should we store saved searches?
Pi:  Start with a local list. Add sync when people need it across devices.  ← Fork from here
├── Original: Sketch a local storage schema.
└── Fork:     What if teams need to share searches from day one?
```

Forking does not send a prompt or run tools. If you fork at your prompt, Pi waits for another message. To replace a prompt, fork at the preceding reply instead.

## Permissions and privacy

Only a **Pi owner** can fork. The server and session workers copy the selected history into a new private session under the same parent. The fork uses the current model and working folder. It preserves context resets and compaction boundaries.

**Both sessions share the same files.** Forking neither creates a Git worktree nor undoes tool effects. Check the history before sharing the fork: it can include tool results and the contents of past mentions, even from before a context reset.

## Limits

- Fork only in the main conversation. For Pi’s replies, choose a complete, successful response. Streaming, interrupted or failed replies, intermediate tool calls and subagent transcripts do not qualify.
- Other branches, subagents, drafts, queued work, usage totals, sharing permissions and session-local settings and objects stay in the original.
- The selected history must fit in 64 MiB. If Pi cannot confirm the transfer, inspect **Fork of …** before retrying. The new session may already exist.
- The buttons depend on Roam’s transcript markup. A custom renderer or a change to that markup can hide them.

## Development

Use Node.js 26.15.1 or later in a [source checkout](https://github.com/nesyeklaf/pi-roam-plugins/tree/main). For browser tests, set `PI_ROAM_BROWSER_TESTS=1` and point `CHROMIUM_BIN` at the Chrome or Chromium executable. Run from the repository root:

```sh
npm ci --ignore-scripts
npm run check --workspace @nesyeklaf/pi-roam-fork
npm test --workspace @nesyeklaf/pi-roam-fork
```

The tests cover private copies, context boundaries across history pages and both button locations. [Contributing](https://github.com/nesyeklaf/pi-roam-plugins/blob/main/CONTRIBUTING.md) · [Security](https://github.com/nesyeklaf/pi-roam-plugins/blob/main/SECURITY.md)

## Credits

Adapted by nesyeklaf from [David Gasquez’s Duplicate Session](https://github.com/davidgasquez/dotfiles/tree/a8b052b9e5728ee83f5f143e302048e433b98649/modules/agents/pi-roam/plugins/duplicate-session).

## License

[MIT](https://github.com/nesyeklaf/pi-roam-plugins/blob/main/packages/fork/LICENSE).
