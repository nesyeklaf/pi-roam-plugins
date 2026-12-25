# Contributing

Keep each plugin usable on its own. A fix for one package should not require installing, testing or releasing another. For a possible vulnerability, follow the [security policy](https://github.com/nesyeklaf/pi-roam-plugins/blob/main/SECURITY.md) instead of opening a public issue.

## Set up a checkout

Use Node.js 26.15.1 or later, npm and Chrome or Chromium. Run commands from the repository root. The private root workspace installs the development tools and Pi Roam 1.11.0 for all packages.

```sh
npm ci --ignore-scripts
```

Set `PI_ROAM_BROWSER_TESTS=1` and point `CHROMIUM_BIN` at your browser executable. For example, in Bash on Linux:

```sh
export PI_ROAM_BROWSER_TESTS=1
export CHROMIUM_BIN=/usr/bin/chromium
```

On Windows with Git Bash, use `export CHROMIUM_BIN='C:/Program Files/Google/Chrome/Application/chrome.exe'` if Chrome is installed there. Without both variables, browser tests can be skipped. Check the test summary.

## Change one plugin

1. Reproduce the problem with synthetic data. Put a regression test in that package’s `test/` directory. Put tests that need more than one plugin in `tests/integration/`.
2. Keep the existing Pi Roam ID. Use the public Pi Roam API and declare required built-ins in `plugin.json`. Do not import code or assets from sibling plugins.
3. Run a focused check. For example:

```sh
npm run check --workspace @nesyeklaf/pi-roam-fork
npm test --workspace @nesyeklaf/pi-roam-fork
```

Use a disposable Pi for manual checks. Do not point a live installation at a review branch. Automated tests use isolated sessions and do not need model credentials.

## Add a plugin

Choose a short, lowercase name with hyphens between words. Replace `example-name` below, then run both commands from the root to create the package and update the shared lockfile:

```sh
npm run new:plugin -- example-name
npm install --ignore-scripts
```

Replace the template placeholders. Check the package name, ID, required built-ins and license notices. Add a usage example and tests. List the plugin in the root catalog with both install commands and a short demo GIF for any user interface.

## Prepare a pull request

- Explain the user-visible change, the previous behavior and the test that distinguishes them. Note any changes to permissions or stored data.
- For a UI change, follow [DESIGN.md](https://github.com/nesyeklaf/pi-roam-plugins/blob/main/DESIGN.md). Use Pi Roam’s `--semantic-*` tokens, not its hex values.
- Update the package README. Use absolute links to files on `main` so they work on npm. For a UI change, refresh `packages/<slug>/assets/demo.gif` with synthetic content only. Exclude real prompts, paths, account details and session links.
- For a release-worthy change, run `npm run changeset` and select only the affected packages. Describe the change for users. Leave version numbers and generated changelog entries to the [release process](https://github.com/nesyeklaf/pi-roam-plugins/blob/main/docs/releasing.md).
- Run all checks below. Report the operating system, browser and any skipped or failing tests. The package check should exercise the packed artifacts without sibling plugins.

```sh
npm run check
npm test
npm run test:integration
npm run verify:packages
```

Preserve copyright and license notices for adapted code. Contributions use the repository’s [MIT license](https://github.com/nesyeklaf/pi-roam-plugins/blob/main/LICENSE).

## Record the README demos

Install FFmpeg and set the two browser variables above. Run `npm run demos` from the repository root. The script opens a disposable Pi in Chromium, uses a test model and an isolated clipboard, and records the interactions in `scripts/demos.mjs`. It never runs during tests or CI.

Inspect each GIF before committing. Keep it under 2 MiB. Check the first and last frames for clipped controls and every frame for personal information. Keep the old PNGs in the repository so the links in earlier npm releases still work. New packages include only the GIF.
