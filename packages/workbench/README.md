# Workbench

A calm, dark graphite look for all of Pi Roam. Rounded panes stand apart by gaps instead of lines, text is set in IBM Plex, and colour is kept for state. Structure, behaviour and data stay as they are.

![A session beside its changes in the Workbench look](https://raw.githubusercontent.com/nesyeklaf/pi-roam-plugins/main/packages/workbench/assets/demo.gif)

## Usage

Install it and reload the page. There is nothing to set. Workbench is dark only: it stays dark even if a person or their device asks for a light theme.

| Colour | Meaning |
| --- | --- |
| Amber | An agent waits for you |
| Teal | An agent works |
| Blue | Something is new, or a link |
| Red | A step failed, or removed lines |
| Green | Added lines |

If you use the [Themes](https://github.com/rcarmo/pi-roam-plugins) plugin, a palette other than **Default** keeps its own colours. Workbench then adds only the type, the radii, the gaps and a filled Send button. With **Default**, your accent tint colours buttons and links as before.

To get the old look back, turn Workbench off in **Plugins** and reload.

## Install

### Local checkout

Run this command from the [repository root](https://github.com/nesyeklaf/pi-roam-plugins). Keep the checkout in place because Pi Roam loads the plugin directly from it.

```sh
pi-roam plugin install ./packages/workbench
```

### npm

This plugin isn't on npm yet. After the first release, you can use this command instead of installing from a checkout:

```sh
pi-roam plugin install npm:@nesyeklaf/pi-roam-workbench
```

## Updates

**Local checkout:** Run `git pull --ff-only` from the repository root. If dependencies changed, run `npm ci --ignore-scripts`. Check **Plugins** before you run `pi-roam apply`: it applies pending changes to all plugins.

**npm:** Once the package is available, run `pi-roam plugin update npm:@nesyeklaf/pi-roam-workbench`.

## Compatibility

Requires Pi Roam 1.11.0 or a later 1.x version. We tested it with Pi Roam 1.11.0 on Windows in Chrome. It needs no other plugin.

We also looked at it together with Threads, Model Picker, Edit Message, Fork from here, Copy session link, Pi Context, Plan, Goals, PowerToys, Subscriptions, Themes, Pi Roam Browser, Generative UI and OpenSpec, at 1440 px and 390 px. It replaces none of Pi Roam's components, so it doesn't compete with plugins that do.

## Permissions and privacy

- The look applies to everyone on your Pi.
- It is a stylesheet and ten font files, served by your Pi. The page asks no other host for anything.
- It stores nothing, reads nothing and gives agents no tools.

## Limits

- Its scoped rules hang on Pi Roam's `data-*` attributes. A later Pi Roam version can rename one, and that part then falls back to Pi Roam's own shape.
- The fonts cover Latin scripts. Other scripts use the device's fonts.
- A phone's browser bar keeps the colour Pi Roam gives it.
- Colours a plugin picks itself stay as they are, such as the project badges of Threads.

## Development

Use Node.js 26.15.1 or later. To run browser tests, set `PI_ROAM_BROWSER_TESTS=1` and point `CHROMIUM_BIN` to your Chrome or Chromium executable.

Run these commands from the [repository root](https://github.com/nesyeklaf/pi-roam-plugins):

```sh
npm ci --ignore-scripts
npm run check --workspace @nesyeklaf/pi-roam-workbench
npm test --workspace @nesyeklaf/pi-roam-workbench
```

`tokens.css` gives Pi Roam's design tokens their colours. `styles.css` holds what tokens can't say. The tests check the drawn values, that they stay the same in every theme, contrast, a palette and a tint as Themes sets them, that no other host is asked, and that turning the plugin off restores every value.

## Credits

Created by nesyeklaf. The type is [IBM Plex](https://github.com/IBM/plex), Copyright IBM Corp., from the [Fontsource](https://fontsource.org) packages `@fontsource/ibm-plex-sans` 5.3.1 and `@fontsource/ibm-plex-mono` 5.3.2.

## License

[MIT](https://github.com/nesyeklaf/pi-roam-plugins/blob/main/packages/workbench/LICENSE). The fonts are under the SIL Open Font License 1.1: [Sans](https://github.com/nesyeklaf/pi-roam-plugins/blob/main/packages/workbench/fonts/OFL-sans.txt), [Mono](https://github.com/nesyeklaf/pi-roam-plugins/blob/main/packages/workbench/fonts/OFL-mono.txt).
