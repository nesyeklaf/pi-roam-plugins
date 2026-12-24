# Standalone package review

Baseline: `512bbcb`. Reviewed against the published Pi Roam 1.11.0 SDK. The workspace move changes paths and npm names, not `roamkit.*` IDs or stored session formats.

## Fork from here

The server admits only the Pi owner, checks creation rights under the source parent and creates a private destination. Only the server can transfer raw history. Failed transfers do not delete the destination. The history includes existing tool results, so review it before sharing a copy.

Previously any text-only assistant entry could be a fork point, including a partial response. The worker now requires the same successful stop reason as the SDK's final-answer reader. The session test seeds aborted, truncated and failed replies and checks that all three are rejected.

## Edit Message

The worker checks ownership of the original prompt, Configure access, the active branch and idle state. The browser also checks Send access. Opening or aborting never creates a branch. A submission can race with a new message or a switch by another participant.

- The worker compares the source tail before creating a branch. The client checks the source again after submission and before switching. A conflicting submission may have run in a separate branch. The SDK offers no atomic conditional switch. A change between the last check and the switch remains possible.
- If the native composer receives a late refusal after the edit has been discarded, it no longer restores a hidden draft.
- A prompt that incorporated a people-only chat digest cannot be faithfully replayed in the new branch. The worker refuses it instead of losing context.

`packages/edit-message/test/safety.test.ts` exercises these cases using an isolated browser and scripted provider.

## Copy session link

The web action builds the URL from the selected session ID and current origin, never the active page's private query or fragment. Only choosing the action writes the clipboard. The browser test checks private access before and after navigation and exercises denied clipboard access. The URL identifies a session; it does not authorize access.

## Packaging

Runtime code uses Pi Roam's public contracts. Transcript button placement still relies on DOM attributes, so the browser tests exercise real controls. Package tests do not depend on sibling plugins. The integration suite loads all three to check that editing, forking and copying coexist. Package verification installs the checkout and extracted npm contents into separate ephemeral Pi instances. That is not an npm registry install. Confirm registry installs after the first approved publication.
