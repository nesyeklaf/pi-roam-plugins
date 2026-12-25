# Branches

Choose where a session works before you send its first message: in the repository folder or in a Git worktree, a second folder of the same repository with its own branch. Inside a session you can switch, rename or remove it. **A switch in the repository folder changes the files for everyone who uses that folder.**

![Choosing a new worktree on the start screen and sending the first message](https://raw.githubusercontent.com/nesyeklaf/pi-roam-plugins/main/packages/branches/assets/demo.gif)

## Usage

Suppose you want to try a new search while another session still works in the same project.

1. Open a new session in the project. Click the branch button below the message box.
2. Choose **Worktree**, enter `feat/search` and click **Create "feat/search"**. Git changes nothing yet.
3. Send your message. The plugin fetches the remote's default branch and creates the worktree beside the repository, in `<repository>-feat-search`. The agent waits until Git has finished, then works there.

If you choose nothing, the session starts in the project's folder as before.

| Choice | What happens when you send |
| --- | --- |
| Repository folder, existing branch | Git switches the repository folder to that branch. |
| Repository folder, new branch | The branch starts at the current commit. Uncommitted changes stay in the folder. |
| Worktree, existing branch | The session gets a worktree for that branch. If the branch already has a folder, the session opens it. |
| Worktree, new branch | The branch starts at the remote's default branch, or at the one you pick under **Start from**. Without a remote it starts at the current commit. |

If Git fails, the agent does not start. The panel shows Git's message and lets you try again, choose another branch, use the repository folder as it is, or cancel. It also asks when the page closed before the session received your choice.

Inside a session, the same button switches to another branch or worktree, renames the current branch, or removes the worktree. The session then works in the new folder.

To move the session to any other folder, choose **Change folder…** in the same panel. Outside a Git repository, the folder's name takes the button's place and opens the same list. The move changes no files and applies from the agent's next step, even while it runs. The project keeps its folder.

## Install

### Local checkout

Run this command from the [repository root](https://github.com/nesyeklaf/pi-roam-plugins). Keep the checkout in place because Pi Roam loads the plugin directly from it.

```sh
pi-roam plugin install ./packages/branches
```

### npm

This plugin isn't on npm yet. After the first release, you can use this command instead of installing from a checkout:

```sh
pi-roam plugin install npm:@nesyeklaf/pi-roam-branches
```

## Updates

**Local checkout:** Run `git pull --ff-only` from the repository root. If dependencies changed, run `npm ci --ignore-scripts`. Check **Plugins** before you run `pi-roam apply`: it applies pending changes to all plugins.

**npm:** Once the package is available, run `pi-roam plugin update npm:@nesyeklaf/pi-roam-branches`.

## Compatibility

Requires Pi Roam 1.11.0 or a later 1.x version, and Git 2.31 or later on the machine where the session works. We tested it with Pi Roam 1.11.0 on Windows and Linux, on the machine that runs Pi Roam. We have not tested machines connected over SSH.

Required built-in plugins: `pi.environments`, `pi.files`, `pi.harness`, `pi.sessions` and `pi.transcript`.

The plugin replaces the component behind **Change location…** because only that component knows the folder on the start screen. The command works as before. Another plugin that replaces the same component conflicts with this one. It works beside [Model Picker](https://github.com/nesyeklaf/pi-roam-plugins/tree/main/packages/model-picker).

## Permissions and privacy

- To see the branches of a folder, a person needs **Use** on its machine. To change a session, they must also be allowed to configure it. Agents cannot use these controls, but an agent can still run Git itself.
- Git runs on the session's machine with the credentials stored there. It never asks for a password. A new worktree contacts the remote. Other choices use what the repository already knows about it. Repository hooks such as `post-checkout` run as usual.
- Your choice is stored on your Pi until the session starts. The plugin deletes choices you left behind after a day, the next time someone makes one.
- If another session blocks a change, the message says so without naming that session.

## Limits

- **Removing a worktree deletes its ignored files**, such as `.env`. The plugin asks first and names the folder. It refuses while there are uncommitted or untracked files, while no branch is checked out, or while another session uses the folder. It also refuses while another worktree or repository is inside, while Git was told to ignore changes to a file (`--skip-worktree`, `--assume-unchanged`), and on Windows while a link leads out of the worktree or stands in for one of its folders, because Git would delete the files behind it. The branch stays.
- A new worktree does not contain ignored files, so a project may need its `.env` or dependencies again.
- Inside a session, you can change the branch only while its agent and its subagents are idle. The plugin also refuses to switch the repository folder while another session uses it.
- The plugin knows about sessions on this Pi, not about your editor or terminal. On Windows, an open file can stop Git halfway through a removal. The session then continues in the repository folder. Close the program and delete the rest of the old folder yourself.
- Renaming changes only the local branch. The folder and the branch on the remote keep their names.
- If Pi Roam restarts while Git runs, the session asks again. If Git had already created the branch, choose it from the list instead of trying again.
- The plugin stops Git after 30 seconds, or after 15 minutes when it fetches or writes a checkout. The session then asks again.
- `feat/a` and `feat-a` would use the same folder. Git refuses the second one.

## Development

Use Node.js 26.15.1 or later. To run browser tests, set `PI_ROAM_BROWSER_TESTS=1` and point `CHROMIUM_BIN` to your Chrome or Chromium executable.

Run these commands from the [repository root](https://github.com/nesyeklaf/pi-roam-plugins):

```sh
npm ci --ignore-scripts
npm run check --workspace @nesyeklaf/pi-roam-branches
npm test --workspace @nesyeklaf/pi-roam-branches
```

The tests run Git against temporary repositories and check every refusal above that protects files. Browser tests start real sessions and check in which folder the agent ran, including with Git that takes 13 seconds and with Git that fails. No test uses your repositories or your Git settings.

## Credits

Created by nesyeklaf. The [worktrees plugin by uesyn](https://github.com/uesyn/dotfiles/tree/main/home-manager/pi-roam/worktrees) showed that a session can create its worktree on send. This plugin contains none of its code.

## License

[MIT](https://github.com/nesyeklaf/pi-roam-plugins/blob/main/packages/branches/LICENSE).
