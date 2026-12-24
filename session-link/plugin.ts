import { plugin } from "@earendil-works/pi-roam/v1";
export const links = plugin("roamkit.session-link");
export const messages = links.messages({
	en: {
		copy: "Copy session link",
		copied: "Session link copied",
		manual: "Clipboard unavailable. Select and copy the link:",
		close: "Close",
	},
	de: {
		copy: "Session-Link kopieren",
		copied: "Session-Link kopiert",
		manual: "Kein Zugriff auf die Zwischenablage. Kopiere den Link hier:",
		close: "Schließen",
	},
});
