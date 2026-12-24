import { arr, int, method, obj, plugin, Session, SessionId } from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { SendPart } from "@earendil-works/pi-roam/v1/sessions";

export const edit = plugin("roamkit.edit-message");
export const messages = edit.messages({
	en: {
		title: "Edit message",
		abort: "Abort",
		send: "Send revision",
		hint: "Sending continues the shared chat from this prompt. Later messages will no longer be visible.",
		changed: "The conversation changed. Reopen the message before sending.",
		uncertain: "The revision may have been sent. Check the conversation before sending again.",
		close: "Close",
	},
	de: {
		title: "Nachricht bearbeiten",
		abort: "Abbrechen",
		send: "Änderung senden",
		hint: "Beim Senden geht der gemeinsame Chat ab dieser Nachricht weiter. Spätere Nachrichten sind dann nicht mehr sichtbar.",
		changed: "Der Chat hat sich geändert. Öffne die Nachricht vor dem Senden erneut.",
		uncertain: "Die Änderung wurde möglicherweise gesendet. Prüfe den Verlauf, bevor du sie erneut sendest.",
		close: "Schließen",
	},
});
const id = int({ min: 1 });
export const Edits = edit.remote("edits", {
	version: 1,
	params: { session: SessionId, conversation: ConversationKey },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	methods: {
		preview: method(obj({ entry: id }), obj({ parts: arr(SendPart), tail: id })),
		branch: method(obj({ entry: id, tail: id }), ConversationKey),
	},
	ticks: { configure: { gives: ["preview", "branch"] } },
});
