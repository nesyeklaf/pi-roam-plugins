# Fork from here

## [0.2.1]

### Patch Changes

- 40bb07a: Show the verified npm install and update commands first in the package README. Local installation from a checkout remains available. No runtime changes.

## [0.2.0]

### Minor Changes

- b570c2a: Move the local plugin source under `packages/` and prepare a standalone public package with installation instructions, a screenshot and the MIT license. Pi Roam 1.11.0 or later in the 1.x series is required.

### Patch Changes

- b570c2a: Reject interrupted, failed and truncated assistant replies instead of using a partial answer as a fork boundary.

## [0.1.0]

- Fork a private session after your own prompt or a finished agent reply.
- Preserve the selected context across history pages, resets and compactions.
- Add English and German actions and integration tests with a scripted provider.
