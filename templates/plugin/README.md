# __title__

TODO: Say what the reader can do with this plugin. Mention any effect on other people, files or permissions before the first instruction.

![TODO: Name the control and show where to find it.](https://raw.githubusercontent.com/nesyeklaf/pi-roam-plugins/main/packages/__slug__/assets/screenshot.png)

## Usage

TODO: Walk through one real task. Name the control, give an example and describe what the reader should see afterward.

## Install

### Local checkout

Run this command from the [repository root](https://github.com/nesyeklaf/pi-roam-plugins). Keep the checkout in place because Pi Roam loads the plugin directly from it.

```sh
pi-roam plugin install ./packages/__slug__
```

### npm

This plugin isn't on npm yet. After the first release, you can use this command instead of installing from a checkout:

```sh
pi-roam plugin install npm:@nesyeklaf/pi-roam-__slug__
```

## Updates

**Local checkout:** Run `git pull --ff-only` from the repository root. If dependencies changed, run `npm ci --ignore-scripts`. Check **Plugins** before you run `pi-roam apply`: it applies pending changes to all plugins.

**npm:** Once the package is available, run `pi-roam plugin update npm:@nesyeklaf/pi-roam-__slug__`.

## Compatibility

Requires Pi Roam __sdk__ or a later 1.x version.

TODO: List the versions you tested and any built-in plugins this plugin needs.

## Permissions and privacy

TODO: Explain who can use the plugin, what data it reads or changes and who can see the result.

## Limits

TODO: Describe a case the plugin can't handle. Explain how to recover and when it's safe to retry.

## Development

Run these commands from the [repository root](https://github.com/nesyeklaf/pi-roam-plugins):

```sh
npm ci --ignore-scripts
npm run check --workspace @nesyeklaf/pi-roam-__slug__
npm test --workspace @nesyeklaf/pi-roam-__slug__
```

TODO: Describe what the tests verify and how to enable browser tests if applicable.

## Credits

TODO: Credit the original authors and link to their work. For a hard fork, name the upstream plugin and explain why you maintain the fork independently. Keep the original copyright notices.

## License

[MIT](https://github.com/nesyeklaf/pi-roam-plugins/blob/main/packages/__slug__/LICENSE).
