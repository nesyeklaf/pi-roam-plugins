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

## Install

With Pi Roam running, clone the repository and install the plugin folder:

```sh
git clone https://github.com/nesyeklaf/pi-roam-plugins.git
cd pi-roam-plugins
pi-roam plugin install ./fork
```

Alternatively, add the local `fork` folder in Pi Roam’s **Plugins** settings. No npm install is needed to use it. See [usage and limits](fork/README.md) for permissions, history, and compatibility.

To update a local checkout, run `git pull --ff-only` and then `pi-roam apply`.

## Development

Use Node.js 26.15.1 or later. Run these commands **from the repository root** so the Roam SDK stays outside plugin folders:

```sh
npm ci --ignore-scripts
npm run check
npm test
```

The server tests use a scripted model. To also run the end-to-end UI test, set `PI_ROAM_BROWSER_TESTS=1` and `CHROMIUM_BIN` to the absolute path of a Chromium or Chrome executable before running `npm test`. No model credentials are needed.

## Credits and license

The fork implementation adapts [David Gasquez’s Duplicate Session](https://github.com/davidgasquez/dotfiles/tree/a8b052b9e5728ee83f5f143e302048e433b98649/modules/agents/pi-roam/plugins/duplicate-session) and takes inspiration from [Edit Message](https://github.com/davidgasquez/dotfiles/tree/main/modules/agents/pi-roam/plugins/edit-message). [MIT license](LICENSE).
