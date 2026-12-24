# Model Picker

Choose the model, reasoning, speed, delegation and tool permission for a session in one panel. It replaces Pi Roam's own picker for everyone on your Pi. Installing it changes no setting: Fast and Ultra start off, and agents run tools without asking, as before.

![Applying the Daily setup, switching on Ultra for Overdrive and choosing the Auto permission](https://raw.githubusercontent.com/nesyeklaf/pi-roam-plugins/main/packages/model-picker/assets/demo.gif)

## Usage

Suppose a small fix turns into a large refactoring.

1. Click the model name below the message box. Choose **Daily** to set a model, its reasoning level and Fast together.
2. Switch on **Ultra**. Reasoning moves to **Max**, and the main agent is told to delegate independent work to subagents.
3. Choose **Auto**, so commands that look risky wait for you. A waiting command appears as a card with the full command.

| Control | What it does |
| --- | --- |
| Setups | Apply a model, reasoning level, Fast and Ultra. The bookmark saves the current setup in that slot. A setup never changes the permission. |
| Reasoning | Sets the thinking level. Drag it, or use the arrow keys. |
| Fast | Requests OpenAI's priority tier. It is faster and **uses more of your quota or budget**. |
| Ultra | Sets reasoning to Max and asks the main agent to delegate. It needs a model with that level and also uses more. |
| Permission | Decides which tool calls wait for a person. |

| Permission | Edits | Commands |
| --- | --- | --- |
| Ask | ask | ask |
| Edits | run | ask |
| Auto | run | ask when they look risky |
| Full (default) | run | run |

These choices belong to a session. Fast and the permission also cover its subagents. Choices on the start screen apply to the next session you start, and to an older session that has none of its own once you write to it.

## Install

### Local checkout

Run this command from the [repository root](https://github.com/nesyeklaf/pi-roam-plugins). Keep the checkout in place because Pi Roam loads the plugin directly from it.

```sh
pi-roam plugin install ./packages/model-picker
```

### npm

This plugin isn't on npm yet. After the first release, you can use this command instead of installing from a checkout:

```sh
pi-roam plugin install npm:@nesyeklaf/pi-roam-model-picker
```

## Updates

**Local checkout:** Run `git pull --ff-only` from the repository root. If dependencies changed, run `npm ci --ignore-scripts`. Check **Plugins** before you run `pi-roam apply`: it applies pending changes to all plugins.

**npm:** Once the package is available, run `pi-roam plugin update npm:@nesyeklaf/pi-roam-model-picker`.

## Compatibility

Requires Pi Roam 1.11.0 or a later 1.x version. We tested it with Pi Roam 1.11.0 on Windows.

Required built-in plugins: `pi.harness`, `pi.preferences`, `pi.providers`, `pi.sessions` and `pi.things`.

## Permissions and privacy

- People who can configure a session can change its choices. Agents can't. Anyone with Participant access or above can answer an approval.
- An approval shows the tool and its complete arguments to people in the session. Calls inside scripts pass the same check. Reading files never asks.
- If the server can't say which permission applies, the call is blocked.
- Choices are stored on your Pi. Setups are saved per person. Fast adds one field to requests sent to OpenAI, and the plugin contacts no other service.
- Turning the plugin off also turns off its approvals.

## Limits

- **Auto is a list of patterns, not a sandbox.** It catches common commands that delete, publish or change the machine. A command can be written so that nothing matches. Use **Ask** when that matters.
- Fast works only with OpenAI and OpenAI Codex providers, for the models listed in `capability.ts`. That list comes from the Codex model catalog of 2026-12-24. Other models show "Not on …".
- Ultra is an instruction. The agent still decides what to delegate.
- A call with more than 20,000 characters of arguments is blocked when it would need approval. Ask the agent to split it.

## Development

Use Node.js 26.15.1 or later. To run browser tests, set `PI_ROAM_BROWSER_TESTS=1` and point `CHROMIUM_BIN` to your Chrome or Chromium executable.

Run these commands from the [repository root](https://github.com/nesyeklaf/pi-roam-plugins):

```sh
npm ci --ignore-scripts
npm run check --workspace @nesyeklaf/pi-roam-model-picker
npm test --workspace @nesyeklaf/pi-roam-model-picker
```

The tests run real session workers and check that calls wait, run or are refused as each permission says, including a command inside a script. Browser tests use the panel at desktop and phone widths. No test sends a request to a model provider.

## Credits

Created by nesyeklaf using Pi Roam's replaceable model picker and its approval requests.

## License

[MIT](https://github.com/nesyeklaf/pi-roam-plugins/blob/main/packages/model-picker/LICENSE).
