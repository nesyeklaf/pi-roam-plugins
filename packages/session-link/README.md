# Copy session link

Copy a session’s URL from the Coding sidebar without switching chats or changing who can open it.

![Copy session link in a session’s Coding sidebar menu](https://raw.githubusercontent.com/nesyeklaf/pi-roam-plugins/main/packages/session-link/assets/screenshot.png)

## Install

**Not yet published to npm.** Install as a Pi owner with Pi Roam running. Choose one source for `roamkit.session-link`; no other package from this repository is required.

**Local checkout:** Run the install command from the repository root. Keep the checkout in place: Pi Roam loads the folder directly. For an existing installation under the old layout, use the [migration guide](https://github.com/nesyeklaf/pi-roam-plugins/blob/main/docs/migration.md) instead.

```sh
git clone https://github.com/nesyeklaf/pi-roam-plugins.git
cd pi-roam-plugins
pi-roam plugin install ./packages/session-link
```

**npm (pending publication):** After the first release, no checkout is needed:

```sh
pi-roam plugin install npm:@nesyeklaf/pi-roam-session-link
```

## Updates

- **Local:** Run `git pull --ff-only` from the checkout root, then `pi-roam apply`. If dependencies changed, run `npm ci --ignore-scripts` before applying. Review other pending plugin changes first.
- **npm:** After publication, run `pi-roam plugin update npm:@nesyeklaf/pi-roam-session-link`. See the [changelog](https://github.com/nesyeklaf/pi-roam-plugins/blob/main/packages/session-link/CHANGELOG.md).

## Compatibility

Tested with Pi Roam 1.11.0. Supported range: `^1.11.0`. Requires the built-in plugins `pi.coding` and `pi.sessions`.

## Usage

1. Stay in **Release notes**. Right-click **Saved searches** in the Coding sidebar or open its **⋯** menu.
2. Choose **Copy session link** (German: **Session-Link kopieren**). Opening the menu alone does not copy anything.
3. Paste the link into the **Release notes** composer. For example:

```text
Check the design decisions in this session before describing saved searches:
http://localhost:3141/at/w/00000000-0000-7000-8000-000000000001?app=pi.coding.app
```

The example host, port and session ID are illustrative. Roam resolves the session’s current project when someone opens the link.

## Permissions and privacy

The plugin runs only in the browser, with no server or worker code. It builds the URL from your current Pi origin (scheme, host and port), the selected session ID and the Coding app identifier. It does not copy the current page’s query string or fragment.

**The link is not an invitation.** It identifies the host and session, but does not export the transcript or change access. A receiving agent needs its own session tools and permission to read the session.

## Limits

- Only available session rows in the Coding sidebar have this action, not project rows.
- A `localhost` link points to the device opening it. Recipients need a route to the same Pi.
- If the browser blocks clipboard access, click the displayed URL to select it and copy it manually.

## Development

Use Node.js 26.15.1 or later in a [source checkout](https://github.com/nesyeklaf/pi-roam-plugins/tree/main). For browser tests, set `PI_ROAM_BROWSER_TESTS=1` and point `CHROMIUM_BIN` at the Chrome or Chromium executable. Run from the repository root:

```sh
npm ci --ignore-scripts
npm run check --workspace @nesyeklaf/pi-roam-session-link
npm test --workspace @nesyeklaf/pi-roam-session-link
```

The browser test uses two private sessions and an isolated clipboard. It checks the inactive row, blocked clipboard access, navigation and unchanged permissions. [Contributing](https://github.com/nesyeklaf/pi-roam-plugins/blob/main/CONTRIBUTING.md) · [Security](https://github.com/nesyeklaf/pi-roam-plugins/blob/main/SECURITY.md)

## Credits

Created by nesyeklaf using Pi Roam’s native Coding sidebar menu.

## License

[MIT](https://github.com/nesyeklaf/pi-roam-plugins/blob/main/packages/session-link/LICENSE).
