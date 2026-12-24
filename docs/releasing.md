# Release one plugin

Each package has its own version. The root is private. Changesets prepares release pull requests, not npm credentials. The three original packages are public. Use the normal release process for updates. First publication applies only to a new package.

## First publication is manual

1. Confirm ownership of the npm scope with `npm whoami` and the npm account or organization settings. A GitHub username is not proof of npm access. Use two-factor authentication. Do not paste login responses or secrets into issues or CI logs.
2. Keep the GitHub Actions variable `RELEASES_ENABLED` unset. On a dedicated release branch run `npm ci --ignore-scripts` and `npm run version-packages` for pending changesets. Review package names, versions, notices and changelogs. The script syncs Roam manifests and bracketed headings. Merge only after approval and both OS checks pass.
3. Verify `npm run verify:packages` on that clean release commit. Inspect `npm pack --dry-run --workspace @nesyeklaf/pi-roam-fork` and repeat for each intended package. Get explicit approval for each exact package name and version. Do not run a blanket workspace publish.
4. From the approved commit, sign in with `npm login`. For example, **only after approval**: `npm publish --workspace @nesyeklaf/pi-roam-fork --access public --ignore-scripts`. Repeat only for explicitly approved initial versions. This makes the package public. Record a GitHub release and a tag of the form `@nesyeklaf/pi-roam-fork@X.Y.Z` on that commit.
5. Check `npm view <name>@<version> dist.integrity`, install `npm:<name>@<version>` into a clean, disposable Pi and confirm the plugin loads by itself. Update the publication notices in the catalog and package README. Never claim a package is available until verified. A later new plugin needs its own bootstrap.

## Enable GitHub releases

- Protect `main`. Require a PR and both OS checks. The sole maintainer reviews the PR before merging and approves deployment separately. In Actions settings allow GitHub Actions to create pull requests. The release PR comes from `changeset-release/main`. The version job explicitly dispatches CI on that branch because GitHub may suppress checks triggered by its own token. Use **Actions → CI → Run workflow** on that branch if necessary. Check the SHA before merging. Do not bypass missing checks.
- Create a protected environment called `npm`. Require a human reviewer and restrict it to `main`. Approving this environment authorizes public publication for the displayed release. Do not enable releases without these protections.
- Configure a [trusted publisher](https://docs.npmjs.com/trusted-publishers/) for each existing npm package. Select GitHub Actions, owner `nesyeklaf`, repository `pi-roam-plugins`, workflow `release.yml`, environment `npm`, and allow `npm publish`. No saved npm token is needed. Configure this near the next release: npm currently requires the first successful trusted publish within two days of setup for each package. An expired configuration must be removed and recreated. Use GitHub-hosted runners and a supported npm CLI.
- Set the repository Actions variable `RELEASES_ENABLED` to `true` only when ready. The workflow evaluates this on the next push to `main`. Unset it to pause new release runs. Cancel pending jobs separately.

## Normal releases

1. Include a changeset with user-facing changes: `npm run changeset`. Select only affected packages. Do not hand-edit versions.
2. After a merge to `main`, the release workflow runs Windows and Linux CI. If checks pass and changesets are pending, the version job opens or updates the release PR. The job can write Git commits and PRs and dispatch CI, but has no npm publishing permission.
3. Review the version diff, lockfile, release notes and CI. Merge with a merge commit or squash. Only a merged release PR from this repository triggers the publish path. The plan compares the previous `main` commit to the merge and checks npm for existing package names. Unchanged and already published versions are excluded.
4. Review the plan before approving the `npm` environment. Only the publish job receives an OpenID Connect identity. It publishes the selected packages with provenance. The final job creates GitHub releases and tags. Verify each package on a disposable Pi.

If a job fails after a partial publish, inspect npm and GitHub first. Never reuse a published version. Rerun the whole workflow on the same SHA so the plan rechecks the registry. Add missing tags or releases for already published versions manually. Check the trusted publisher configuration if npm reports an authentication error. See [Changesets](https://github.com/changesets/action) and [npm scoped packages](https://docs.npmjs.com/creating-and-publishing-scoped-public-packages/).
