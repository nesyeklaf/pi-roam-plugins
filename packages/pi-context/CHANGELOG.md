## [0.2.0]

- Checks the size of every main request before it is sent. If it stays too large, Pi Context stops and names the reason in the conversation.
- Replaces finished work steps from 90% instead of the whole older part. Reopened steps return to the original if they fit.
- Keeps the newest chapters in the request and lists older ones in an index. `history_read` reads a chapter by its ID.
- Adds standing rules: the model records your lasting instructions, and you can add, change and remove them in the side pane.
- Lets you list up to three historian models per provider in the settings. The historian starts at 50%, uses no unlisted model and pauses after three failures in a row, also across a restart.
- Handoffs name what they leave out, also when the historian fails or is off.
- `history_read` returns long outputs completely in pages of at most 15,000 characters.
- Notes survive Pi Roam's own compaction.
- The source folder is now `packages/pi-context`, because Pi Roam ships a plugin folder named `context`.

See [Return to an earlier version](README.md#return-to-an-earlier-version) before you go back to 0.1.0.

## [0.1.0]

- Ported the cache-aware context policy, output filters, history tools, notebook and non-recursive historian from nesyeklaf/pi-context 98942ed.
- Added Pi Roam worker hooks, Durable storage, per-place tool switches and a session side pane with per-cut undo.
