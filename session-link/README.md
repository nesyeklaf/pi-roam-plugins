# Copy session link

Right-click a session in the Coding sidebar and choose **Copy session link**. In German, the action is **Session-Link kopieren**. You can also find it in the row's **⋯** menu. Opening the menu alone does not copy anything.

Stay in session A, copy the link to session B and paste it into A's composer. For example:

```text
Check the decisions in this session before you change the API:
http://localhost:3141/at/w/<session-id>?app=pi.coding.app
```

The host and port above are examples. The plugin uses your current Pi origin and Roam's `/at/w/` route. The path ends in the clicked session's ID. Roam resolves its current project when you open the link. The plugin never copies the current page's query or fragment.

A link identifies the session. It does **not** export the transcript, grant access, or create an invite. A receiving agent needs its own session tools and permission to read that session. A localhost URL points to the device opening it.

If the browser blocks clipboard access, click the displayed URL to select it and copy it manually.

## Install

From the [repository root](../README.md#install) with Pi Roam running:

```sh
pi-roam plugin install ./session-link
```

`roamkit.session-link` runs in the browser only. It adds a native Coding sidebar menu item, with no server or worker code. Tested with Pi Roam 1.11.0. The browser test uses two private sessions and an isolated clipboard so it does not overwrite your own clipboard.
