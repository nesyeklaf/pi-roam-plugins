# Copy session link

Copy a link to another session from the Coding sidebar without leaving your current conversation. The link identifies the session but grants no access.

![Copy session link in a session’s Coding sidebar menu](https://raw.githubusercontent.com/nesyeklaf/pi-roam-plugins/main/packages/session-link/assets/screenshot.png)

## Usage

Suppose you're writing release notes and want Pi to check a decision from another session.

1. Keep **Release notes** open. In the Coding sidebar, right-click **Saved searches** or open its **⋯** menu.
2. Choose **Copy session link** (**Session-Link kopieren** in German). Opening the menu alone leaves your clipboard unchanged.
3. Paste the link into **Release notes** with your request:

```text
Check the design decisions in this session before describing saved searches:
http://localhost:3141/at/w/00000000-0000-7000-8000-000000000001?app=pi.coding.app
```

The host, port and session ID above are examples. Pi Roam looks up the session's current project when you open the link.

## Install

Only Pi owners can install plugins. If Pi Roam isn't running, start it with `pi-roam start`.

`roamkit.session-link` works on its own. Install it from npm or a local checkout, not both.

### [npm](https://www.npmjs.com/package/@nesyeklaf/pi-roam-session-link)

```sh
pi-roam plugin install npm:@nesyeklaf/pi-roam-session-link
```

### Local checkout

If you installed the plugin before it moved to `packages/`, [follow the migration guide](https://github.com/nesyeklaf/pi-roam-plugins/blob/main/docs/migration.md) instead.

```sh
git clone https://github.com/nesyeklaf/pi-roam-plugins.git
cd pi-roam-plugins
pi-roam plugin install ./packages/session-link
```

Keep the checkout in place. Pi Roam loads the plugin directly from `packages/session-link`.

## Updates

For an npm installation, run:

```sh
pi-roam plugin update npm:@nesyeklaf/pi-roam-session-link
```

**Local checkout:** Run `git pull --ff-only` from the repository root. If dependencies changed, run `npm ci --ignore-scripts`. Check **Plugins** before you run `pi-roam apply`: it applies pending changes to all plugins.

[Changelog](https://github.com/nesyeklaf/pi-roam-plugins/blob/main/packages/session-link/CHANGELOG.md)

## Compatibility

We tested this plugin with Pi Roam 1.11.0 on Windows and Linux. It also supports later 1.x versions (`^1.11.0`).

Required built-in plugins: `pi.coding` and `pi.sessions`.

## Permissions and privacy

The URL contains the session ID, not the transcript or an invitation. An agent needs both a way to read sessions and permission to open this one.

The plugin runs entirely in your browser. It builds the URL from the address you use to reach Pi Roam, the selected session ID and the Coding app identifier. It doesn't copy query parameters or fragments from the page you're viewing.

## Limits

- The menu item appears on available sessions in the Coding sidebar, not on projects.
- A `localhost` link points to the device that opens it. Someone on another device needs an address that reaches the same Pi.
- If your browser blocks clipboard access, click the URL that appears to select it, then copy it manually.

## Development

Use Node.js 26.15.1 or later. To run browser tests, set `PI_ROAM_BROWSER_TESTS=1` and point `CHROMIUM_BIN` to your Chrome or Chromium executable.

Run these commands from the [repository root](https://github.com/nesyeklaf/pi-roam-plugins/tree/main):

```sh
npm ci --ignore-scripts
npm run check --workspace @nesyeklaf/pi-roam-session-link
npm test --workspace @nesyeklaf/pi-roam-session-link
```

The browser test copies a link between two private sessions and checks that it opens the right session without changing permissions. It also tests the manual fallback when the browser blocks clipboard access.

[Contributing](https://github.com/nesyeklaf/pi-roam-plugins/blob/main/CONTRIBUTING.md) · [Security](https://github.com/nesyeklaf/pi-roam-plugins/blob/main/SECURITY.md)

## Credits

Created by nesyeklaf using Pi Roam’s native Coding sidebar menu.

## License

[MIT](https://github.com/nesyeklaf/pi-roam-plugins/blob/main/packages/session-link/LICENSE).
