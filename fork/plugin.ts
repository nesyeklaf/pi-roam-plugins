import { arr, int, method, obj, opt, plugin, Server, Session, SessionId, unknown } from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { LocationOrNull, ModelChoiceOrNull } from "@earendil-works/pi-roam/v1/sessions";

export const fork = plugin("roamkit.fork");
export const messages = fork.messages({
	en: {
		fork: "Fork from here",
		busy: "Wait for Pi to finish before forking this session.",
		incomplete:
			"The new session was created, but the history transfer could not be confirmed. Check the copy before retrying.",
		large: "Selected history exceeds the 64 MiB limit.",
	},
	de: {
		fork: "Ab hier verzweigen",
		busy: "Warte, bis Pi fertig ist.",
		incomplete:
			"Die neue Session wurde erstellt, aber die Übertragung ist unbestätigt. Prüfe sie vor einem erneuten Versuch.",
		large: "Der ausgewählte Verlauf überschreitet das Limit von 64 MiB.",
	},
});

const Boundary = obj({ conversation: ConversationKey, entry: int({ min: 1 }) });

// The page can only name a source. It never supplies entries or chooses a destination.
export const Forks = fork.remote("forks", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	methods: { make: method(obj({ session: SessionId, through: Boundary }), SessionId) },
});

// Full Durable entries include private mention expansions. Only the server talks to this worker object.
const Entries = arr(unknown());
export const History = fork.remote("history", {
	version: 1,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	methods: {
		snapshot: method(
			obj({ through: opt(Boundary) }),
			obj({ model: ModelChoiceOrNull, location: LocationOrNull, entries: Entries }),
		),
		seed: method(obj({ entries: Entries })),
	},
});
