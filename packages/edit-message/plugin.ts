import { arr, int, method, obj, plugin, Session, SessionId } from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { SendPart } from "@earendil-works/pi-roam/v1/sessions";

export const edit = plugin("roamkit.edit-message");
export const messages = edit.messages({
	en: {
		title: "Edit message",
		busy: "Wait for Pi to finish before editing a message.",
		abort: "Abort",
		hint: "Sending hides later messages for everyone.",
		changed: "The conversation changed. Reopen the message before sending.",
		chat: "This prompt includes chat context that an edit cannot preserve.",
		conflict: "Pi received the revision on a separate branch. The editor did not switch conversations.",
		uncertain: "The revision may have been sent. Check the conversation before sending again.",
		close: "Close",
	},
	de: {
		title: "Nachricht bearbeiten",
		busy: "Warte, bis Pi fertig ist.",
		abort: "Abbrechen",
		hint: "Senden blendet spätere Nachrichten für alle aus.",
		changed: "Der Chat hat sich geändert. Öffne die Nachricht vor dem Senden erneut.",
		chat: "Diese Nachricht enthält Chatkontext, der beim Bearbeiten verloren gehen würde.",
		conflict: "Pi hat die Änderung auf einem separaten Zweig erhalten. Der Editor hat den Chat nicht gewechselt.",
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
