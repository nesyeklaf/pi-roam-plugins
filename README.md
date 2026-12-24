# Pi Roam Plugins

Independent plugins for [Pi Roam](https://docs.earendil.com/pi/latest/roam). Each plugin lives in its own folder and can be installed separately. These are not Pi CLI extensions.

## [Fork from here](fork/)

Explore another direction without losing the original conversation. Click the split icon on **your prompt** or **Pi’s reply** to open a private session ending at that message.

```text
You: Compare SQLite and Postgres.
Pi:  Here are the trade-offs.       ← Fork from here
├── Original: Let's use Postgres.
└── Fork:     What if we need offline support?
```

The selected message is included. Later turns stay in the original. Forking does not send a prompt or run tools. **The two sessions share a working folder**, so file changes are visible to both.

## [Edit Message](edit-message/)

Click the pencil to edit a prompt in Pi Roam's native composer with @ mentions and / templates. **Abort** or **Escape** discards the edit without hiding later messages or replacing your draft. Only **Send** switches the shared session to a new branch. Use Fork from here instead if you want to keep both paths in the sidebar.

## [Copy session link](session-link/)

Right-click a session in the Coding sidebar and choose **Copy session link**. Paste its local URL into another session without switching chats or changing access.

## Install

With Pi Roam running, clone the repository. Install only the folders you want. If you already use `david.edit-message`, [disable it first](edit-message/README.md#switching-from-davidedit-message) to avoid two different pencil actions.

```sh
git clone https://github.com/nesyeklaf/pi-roam-plugins.git
cd pi-roam-plugins
pi-roam plugin install ./fork
pi-roam plugin install ./edit-message
pi-roam plugin install ./session-link
```

Alternatively, add the individual plugin folders in Pi Roam’s **Plugins** settings. No npm install is needed to use it. See [Fork from here](fork/README.md), [Edit Message](edit-message/README.md) and [Copy session link](session-link/README.md) for permissions and compatibility.

To update a local checkout, run `git pull --ff-only` and then `pi-roam apply`.

## Development

Use Node.js 26.15.1 or later. Run these commands **from the repository root** so the Roam SDK stays outside plugin folders:

```sh
npm ci --ignore-scripts
npm run check
npm test
```

The server tests use a scripted model. To also run the end-to-end UI tests, set `PI_ROAM_BROWSER_TESTS=1` and `CHROMIUM_BIN` to the absolute path of a Chromium or Chrome executable before running `npm test`. No model credentials are needed.

## Credits and license

The fork implementation adapts [David Gasquez’s Duplicate Session](https://github.com/davidgasquez/dotfiles/tree/a8b052b9e5728ee83f5f143e302048e433b98649/modules/agents/pi-roam/plugins/duplicate-session). Our editor adapts his [Edit Message](https://github.com/davidgasquez/dotfiles/tree/0374c64bf7b6ba85344e46a53b08052a5b47ae10/modules/agents/pi-roam/plugins/edit-message). [MIT license](LICENSE).
