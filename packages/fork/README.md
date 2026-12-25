# Fork from here

Choose one of your prompts or a finished reply. Pi copies the conversation through that message into a new private session. The original conversation stays intact.

**The sessions share a working folder.** If you edit a file in one session, the other sees the change.

![Clicking Fork below a prompt opens a private session without the later reply](https://raw.githubusercontent.com/nesyeklaf/pi-roam-plugins/main/packages/fork/assets/demo.gif)

## Usage

1. In the main conversation, wait for Pi to finish and for the message queue to empty. While an agent in the session works, the buttons are dimmed.
2. Choose **Fork from here** (**Ab hier verzweigen** in German). The split icon sits below the right edge of your prompt. On Pi's replies, it sits next to Copy and Quote.
3. Type your next message in the new session, **Fork of …**. Later messages stay in the original.

For example, fork at Pi's reply to explore two designs for saved searches:

```text
You: How should we store saved searches?
Pi:  Start with a local list. Add sync when people need it across devices.
├── Original: Sketch a local storage schema.
└── Fork:     What if teams need to share searches from day one?
```

Forking doesn't send a message or run tools. If you fork at your own prompt, the copy includes that prompt and Pi waits for your next message. To try a different prompt, fork at the reply just before it.

## Install

`roamkit.fork` works on its own. Install it from npm or a local checkout, not both.

### [npm](https://www.npmjs.com/package/@nesyeklaf/pi-roam-fork)

```sh
pi-roam plugin install npm:@nesyeklaf/pi-roam-fork
```

### Local checkout

If you installed the plugin before it moved to `packages/`, [follow the migration guide](https://github.com/nesyeklaf/pi-roam-plugins/blob/main/docs/migration.md) instead.

```sh
git clone https://github.com/nesyeklaf/pi-roam-plugins.git
cd pi-roam-plugins
pi-roam plugin install ./packages/fork
```

Keep the checkout in place. Pi Roam loads the plugin directly from `packages/fork`.

## Updates

For an npm installation, run:

```sh
pi-roam plugin update npm:@nesyeklaf/pi-roam-fork
```

**Local checkout:** Run `git pull --ff-only` from the repository root. If dependencies changed, run `npm ci --ignore-scripts`. Check **Plugins** before you run `pi-roam apply`: it applies pending changes to all plugins.

[Changelog](https://github.com/nesyeklaf/pi-roam-plugins/blob/main/packages/fork/CHANGELOG.md)

## Compatibility

We tested this plugin with Pi Roam 1.11.0 on Windows and Linux. It also supports later 1.x versions (`^1.11.0`).

Required built-in plugins: `pi.harness`, `pi.sessions` and `pi.transcript`.

## Permissions and privacy

To fork a session, you must be a Pi owner and have permission to create sessions alongside the original. The fork uses the current model and working folder. It preserves context resets and compaction boundaries.

Review the copy before sharing it. Its history can include tool results and the contents of earlier mentions, even those from before a context reset. Forking doesn't create a Git worktree or undo anything a tool has done.

## Limits

- You can't fork at a tool call or in a subagent transcript. Pi's reply must have finished successfully. Replies that are still streaming, cut short or interrupted don't qualify.
- Pi copies the selected history, not other branches, subagents, drafts, queued work or usage totals. It leaves sharing permissions and session-specific settings and objects in the original session.
- The selected history must fit in 64 MiB. If Pi can't confirm the transfer, look for **Fork of …** and check its history before trying again. The copy may already exist.
- The button relies on Pi Roam's transcript markup. A custom renderer or a change to that markup can hide it.

## Development

Use Node.js 26.15.1 or later. To run browser tests, set `PI_ROAM_BROWSER_TESTS=1` and point `CHROMIUM_BIN` to your Chrome or Chromium executable.

Run these commands from the [repository root](https://github.com/nesyeklaf/pi-roam-plugins/tree/main):

```sh
npm ci --ignore-scripts
npm run check --workspace @nesyeklaf/pi-roam-fork
npm test --workspace @nesyeklaf/pi-roam-fork
```

The tests check that forks stay private, preserve context boundaries across pages of history and work from both prompts and replies.

[Contributing](https://github.com/nesyeklaf/pi-roam-plugins/blob/main/CONTRIBUTING.md) · [Security](https://github.com/nesyeklaf/pi-roam-plugins/blob/main/SECURITY.md)

## Credits

Fork from here is a hard fork of [David Gasquez’s Duplicate Session](https://github.com/davidgasquez/dotfiles/tree/a8b052b9e5728ee83f5f143e302048e433b98649/modules/agents/pi-roam/plugins/duplicate-session). I maintain it independently so I can keep developing message-level forks.

## License

[MIT](https://github.com/nesyeklaf/pi-roam-plugins/blob/main/packages/fork/LICENSE).
