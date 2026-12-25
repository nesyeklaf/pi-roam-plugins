# Roadmap

Ideas, not commitments. None of them has a date.

## Branches (planned plugin)

The first version only adds a branch and worktree picker beside the model picker, on the new-session screen and inside a session. These ideas come after it:

- **Copy ignored files:** copy the files listed in `.worktreeinclude`, such as `.env`, into a new worktree. Git leaves ignored files out, so many projects do not run there without them.
- **Remember the choice per project:** start the next session with the last choice of repository folder or worktree.
- **Run a setup command:** run a command such as `npm ci` after creating a worktree. The command comes from the repository, so a person must approve it first.
- **Start from a pull request:** enter `#123` to open the branch of that pull request. This needs the GitHub CLI on the session's machine.
- **Offer cleanup on archive:** ask whether to remove the worktree when its session is archived. Keep it while it has uncommitted changes, unpushed commits or another session.

## Fork from here

- **Fork into a worktree:** give the new session its own worktree. Today both sessions use the same files. Decide first whether uncommitted changes come along.
