import {
	arr,
	bool,
	EpochMs,
	FolderPath,
	lit,
	MessageSchema,
	method,
	nul,
	obj,
	oneOf,
	opt,
	PersonId,
	plugin,
	Server,
	SessionId,
	type Static,
	str,
	union,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { Location } from "@earendil-works/pi-roam/v1/harness";

export const branches = plugin("roamkit.branches");

export const messages = branches.messages({
	en: {
		title: "Choose a branch",
		location: "Change location…",
		folder: "Change folder…",
		repository: "Repository folder",
		worktree: "Worktree",
		detached: "No branch",
		checking: "Checking the repository…",
		unreadable: (why: string) => `Git can't read this folder: ${why}`,
		search: "Find or create a branch",
		current: "Current",
		opensWorktree: "Has a worktree",
		opensRepository: "In the repository folder",
		none: "No branch matches.",
		more: "Only the most recent branches are listed. Type the full name to find another.",
		create: (name: string) => `Create "${name}"`,
		fromCurrent: (name: string) => `Starts at the current commit of ${name}. Uncommitted changes stay.`,
		base: "Start from",
		baseDefault: (remote: string) => `Default branch of ${remote}, fetched first`,
		baseHead: "Current commit",
		onSend: "Git changes nothing until you send the first message.",
		bareHint: "This repository is bare and has no folder of its own.",
		rename: "Rename branch…",
		renameTitle: (name: string) => `Rename ${name}`,
		renameHint: "The folder and the branch on the remote keep their names.",
		newName: "New name",
		save: "Rename",
		remove: "Remove worktree…",
		removeTitle: (name: string) => `Remove the worktree of ${name}?`,
		removeText: (folder: string) =>
			`This deletes ${folder}, including ignored files such as .env. The branch stays, and the session moves to the repository folder.`,
		removeNow: "Remove worktree",
		back: "Back",
		working: (branch: string) => `Preparing ${branch}…`,
		removing: "Removing the worktree…",
		waits: "The agent waits until Git has finished.",
		askTitle: "Where should this session work?",
		askText: (branch: string) =>
			`You chose ${branch}, but the page closed before this session got your choice. The agent waits for you.`,
		failedTitle: (branch: string) => `Git could not prepare ${branch}`,
		failedText: "The agent has not started.",
		useBranch: (branch: string) => `Use ${branch}`,
		useWorktree: (branch: string) => `Use ${branch} in a worktree`,
		other: "Choose another branch…",
		retry: "Try again",
		asIs: "Use the repository folder as it is",
		cancel: "Cancel",
		cancelHint: "Cancel stops the agent. Your next message asks again.",
		readOnly: "Someone who may configure this session has to decide.",
		noScratch: "A running session can't move to a new scratch folder. Choose a folder instead.",
		gitSaid: (words: string) => words,
		interrupted: "Pi Roam restarted while Git was running. Check the repository, then try again.",
		notARepository: "This folder is not in a Git repository.",
		notAName: (name: string) => `"${name}" is not a valid branch name.`,
		bare: "This repository is bare and has no folder of its own. Choose a worktree.",
		bareBack: "This repository is bare, so the session has no repository folder to go back to.",
		exists: (name: string) => `The branch "${name}" already exists. Choose it from the list instead.`,
		gone: (name: string) => `The branch "${name}" no longer exists.`,
		noDefault: (remote: string) => `The remote "${remote}" names no default branch. Pick the branch to start from.`,
		noFolder: (folder: string, at: string) => `The folder "${folder}" does not exist on ${at}.`,
		missing: (folder: string) =>
			`Git lists a worktree at ${folder}, but the folder is gone. Run "git worktree prune", then try again.`,
		notAWorktree: "This is the repository folder, not a worktree.",
		nested: (folder: string) => `Another worktree is inside this one: ${folder}. Remove or move it first.`,
		unfinished: (folder: string) =>
			`Git stopped before the worktree at ${folder} was complete. Delete it with "git worktree remove -f -f", then try again.`,
		slow: (command: string) => `"git ${command}" took too long and was stopped.`,
		repositoryInside: (folder: string) =>
			`Another repository is inside this worktree: ${folder}. Its work would be deleted. Remove or move it first.`,
		linkOut: (link: string) => `Git would delete the files behind the link ${link}. Remove the link first.`,
		hiddenEdits: (file: string) =>
			`Git was told to ignore changes to "${file}", so they could be lost. Run "git update-index --no-skip-worktree --no-assume-unchanged" on the file first.`,
		leftover: (folder: string) =>
			`Git removed the worktree but could not delete everything in ${folder}. The session is in the repository folder now. Close programs that use the old folder, then delete the rest yourself.`,
		detachedLoss: "No branch is checked out here, so commits could be lost. Create a branch first.",
		dirty: (count: number) =>
			count === 1
				? "1 uncommitted change would be lost. Commit or discard it first."
				: `${count} uncommitted changes would be lost. Commit or discard them first.`,
		ownAgent: "An agent of this session is running. Stop it or wait until it has finished.",
		otherAgent: "An agent of another session is running in this folder. Wait until it has finished.",
		otherSession: "Another session uses this folder. Archive it or move it first.",
		noLocation: "This session works in no folder.",
		noMachine: "The machine of this session can't be reached.",
		movedOn: "This session is no longer waiting for a choice.",
	},
	de: {
		title: "Branch wählen",
		location: "Ort ändern…",
		folder: "Ordner wechseln…",
		repository: "Repository-Ordner",
		worktree: "Worktree",
		detached: "Kein Branch",
		checking: "Repository wird geprüft…",
		unreadable: (why: string) => `Git kann diesen Ordner nicht lesen: ${why}`,
		search: "Branch suchen oder anlegen",
		current: "Aktuell",
		opensWorktree: "Hat einen Worktree",
		opensRepository: "Im Repository-Ordner",
		none: "Kein Branch passt.",
		more: "Die Liste zeigt nur die neuesten Branches. Gib den ganzen Namen ein, um einen anderen zu finden.",
		create: (name: string) => `„${name}“ anlegen`,
		fromCurrent: (name: string) => `Beginnt beim aktuellen Commit von ${name}. Nicht committete Änderungen bleiben.`,
		base: "Ausgangspunkt",
		baseDefault: (remote: string) => `Standard-Branch von ${remote}, vorher abgerufen`,
		baseHead: "Aktueller Commit",
		onSend: "Git ändert nichts, bis du die erste Nachricht sendest.",
		bareHint: "Dieses Repository ist „bare“ und hat keinen eigenen Ordner.",
		rename: "Branch umbenennen…",
		renameTitle: (name: string) => `${name} umbenennen`,
		renameHint: "Der Ordner und der Branch auf dem Remote behalten ihre Namen.",
		newName: "Neuer Name",
		save: "Umbenennen",
		remove: "Worktree entfernen…",
		removeTitle: (name: string) => `Worktree von ${name} entfernen?`,
		removeText: (folder: string) =>
			`Das löscht ${folder} samt ignorierter Dateien wie .env. Der Branch bleibt, und die Session wechselt in den Repository-Ordner.`,
		removeNow: "Worktree entfernen",
		back: "Zurück",
		working: (branch: string) => `${branch} wird vorbereitet…`,
		removing: "Worktree wird entfernt…",
		waits: "Der Agent wartet, bis Git fertig ist.",
		askTitle: "Wo soll diese Session arbeiten?",
		askText: (branch: string) =>
			`Du hast ${branch} gewählt, aber die Seite wurde geschlossen, bevor die Session deine Wahl bekam. Der Agent wartet auf dich.`,
		failedTitle: (branch: string) => `Git konnte ${branch} nicht vorbereiten`,
		failedText: "Der Agent hat noch nicht begonnen.",
		useBranch: (branch: string) => `${branch} verwenden`,
		useWorktree: (branch: string) => `${branch} in einem Worktree verwenden`,
		other: "Anderen Branch wählen…",
		retry: "Erneut versuchen",
		asIs: "Repository-Ordner unverändert verwenden",
		cancel: "Abbrechen",
		cancelHint: "Abbrechen stoppt den Agenten. Deine nächste Nachricht fragt erneut.",
		readOnly: "Das muss jemand entscheiden, der diese Session konfigurieren darf.",
		noScratch:
			"Eine laufende Session kann nicht in einen neuen temporären Ordner wechseln. Wähle stattdessen einen Ordner.",
		gitSaid: (words: string) => words,
		interrupted: "Pi Roam wurde neu gestartet, während Git lief. Prüfe das Repository und versuche es erneut.",
		notARepository: "Dieser Ordner liegt in keinem Git-Repository.",
		notAName: (name: string) => `„${name}“ ist kein gültiger Branch-Name.`,
		bare: "Dieses Repository ist „bare“ und hat keinen eigenen Ordner. Wähle einen Worktree.",
		bareBack:
			"Dieses Repository ist „bare“. Die Session hat deshalb keinen Repository-Ordner, in den sie zurück kann.",
		exists: (name: string) => `Der Branch „${name}“ existiert schon. Wähle ihn aus der Liste.`,
		gone: (name: string) => `Der Branch „${name}“ existiert nicht mehr.`,
		noDefault: (remote: string) => `Das Remote „${remote}“ nennt keinen Standard-Branch. Wähle den Ausgangspunkt.`,
		noFolder: (folder: string, at: string) => `Der Ordner „${folder}“ existiert auf ${at} nicht.`,
		missing: (folder: string) =>
			`Git kennt einen Worktree unter ${folder}, aber der Ordner fehlt. Führe „git worktree prune“ aus und versuche es erneut.`,
		notAWorktree: "Das ist der Repository-Ordner, kein Worktree.",
		nested: (folder: string) =>
			`In diesem Worktree liegt ein weiterer: ${folder}. Entferne oder verschiebe ihn zuerst.`,
		unfinished: (folder: string) =>
			`Git wurde beendet, bevor der Worktree unter ${folder} fertig war. Lösche ihn mit „git worktree remove -f -f“ und versuche es erneut.`,
		slow: (command: string) => `„git ${command}“ hat zu lange gedauert und wurde beendet.`,
		repositoryInside: (folder: string) =>
			`In diesem Worktree liegt ein anderes Repository: ${folder}. Dessen Arbeit würde gelöscht. Entferne oder verschiebe es zuerst.`,
		linkOut: (link: string) =>
			`Git würde die Dateien hinter der Verknüpfung ${link} löschen. Entferne zuerst die Verknüpfung.`,
		hiddenEdits: (file: string) =>
			`Git soll Änderungen an „${file}“ ignorieren, deshalb könnten sie verloren gehen. Führe zuerst „git update-index --no-skip-worktree --no-assume-unchanged“ für die Datei aus.`,
		leftover: (folder: string) =>
			`Git hat den Worktree entfernt, konnte aber nicht alles in ${folder} löschen. Die Session ist jetzt im Repository-Ordner. Schließe Programme, die den alten Ordner nutzen, und lösche den Rest selbst.`,
		detachedLoss: "Hier ist kein Branch ausgecheckt. Commits könnten verloren gehen. Lege zuerst einen Branch an.",
		dirty: (count: number) =>
			count === 1
				? "1 nicht committete Änderung ginge verloren. Committe oder verwirf sie zuerst."
				: `${count} nicht committete Änderungen gingen verloren. Committe oder verwirf sie zuerst.`,
		ownAgent: "Ein Agent dieser Session läuft. Stoppe ihn oder warte, bis er fertig ist.",
		otherAgent: "Ein Agent einer anderen Session läuft in diesem Ordner. Warte, bis er fertig ist.",
		otherSession: "Eine andere Session nutzt diesen Ordner. Archiviere oder verschiebe sie zuerst.",
		noLocation: "Diese Session arbeitet in keinem Ordner.",
		noMachine: "Der Rechner dieser Session ist nicht erreichbar.",
		movedOn: "Diese Session wartet nicht mehr auf eine Wahl.",
	},
});

const Name = str({ max: 250 });

/** A local branch, or a remote's as this repository last fetched it; `path`: the checkout that has it. */
export const Ref = obj({ name: str(), remote: str(), path: str() });
export type Ref = Static<typeof Ref>;

/** What the picker shows of a folder's repository. */
export const Look = obj({
	root: str(),
	/** The repository folder, "" for a bare repository. */
	repository: str(),
	name: str(),
	/** Whether `root` is a worktree added to the repository. */
	linked: bool(),
	/** The branch in `root`, and the one in the repository folder; "" when none is checked out. */
	branch: str(),
	repositoryBranch: str(),
	/** Where a new worktree's branch starts by default; "" without a remote. */
	remote: str(),
	refs: arr(Ref),
	more: bool(),
});
export type Look = Static<typeof Look>;

/**
 * Where a session should work. `create`: a new branch; its base counts only for a worktree (`null`: the remote's
 * default branch), as a new branch in the repository folder starts at the commit there.
 */
export const Choice = obj({
	where: oneOf("repository", "worktree"),
	branch: str({ min: 1, max: 250 }),
	create: union([nul(), obj({ base: union([nul(), obj({ name: Name, remote: Name })]) })]),
});
export type Choice = Static<typeof Choice>;

/** The repository a folder of `machine` is in, for a person with Use on it in `workspace`. */
export const Repository = branches.remote("repository", {
	version: 1,
	params: { workspace: WorkspaceId, machine: MachineId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: {},
	methods: { look: method(obj({ folder: FolderPath }), union([Look, nul()])) },
});

/**
 * What a person chose for the session they are about to start, held by the page while its start screen shows. It
 * changes nothing in Git. The server keeps it so that a session whose page closed is not started somewhere else.
 */
export const Draft = branches.remote("draft", {
	version: 1,
	params: { draft: str({ min: 1, max: 100 }) },
	hostAddress: () => Server(),
	admission: obj({ person: PersonId }),
	state: {},
	methods: {
		save: method(obj({ workspace: WorkspaceId, machine: MachineId, folder: FolderPath, choice: Choice })),
		drop: method(),
		/** Gives the choice to the session it was made for; false for any other session. */
		link: method(obj({ session: SessionId }), bool()),
	},
});

/** What Git runs for: a session's start, a change to one that has started, or the removal of its worktree. */
export const Work = oneOf("start", "change", "remove");
export type Work = Static<typeof Work>;

/**
 * Whether a session's agent may work. `free` and `done`: yes. `ask`: a choice was made for it and never arrived.
 * `working`: Git runs. `failed`: Git refused, and a person has to decide.
 */
export const Status = union([
	obj({ kind: lit("free") }),
	obj({ kind: lit("ask"), choice: Choice }),
	obj({ kind: lit("working"), what: Work, choice: Choice }),
	obj({ kind: lit("failed"), choice: Choice, why: MessageSchema }),
	obj({ kind: lit("done"), at: EpochMs }),
]);
export type Status = Static<typeof Status>;

export const released = (status: Status) => status.kind === "free" || status.kind === "done";

/** A session's checkout: what its agent waits for, and what people who may configure it change. */
export const Checkout = branches.remote("checkout", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({ person: union([PersonId, nul()]) }),
	state: { status: Status },
	methods: {
		/**
		 * Asked by the session's worker before each model request, with who started the session: whether the agent may work, and
		 * where the server has it work now.
		 */
		begin: method(obj({ person: opt(PersonId) }), obj({ status: Status, location: union([Location, nul()]) })),
		/** Decides for a waiting session: Git with this choice, the folder as it is, or stop the agent. */
		settle: method(union([obj({ use: Choice }), obj({ use: lit("folder") }), obj({ use: lit("stop") })])),
		/** Moves a started session to a choice. */
		change: method(Choice),
		rename: method(obj({ from: Name, to: Name })),
		/** Removes the worktree the session works in and moves it to the repository folder. */
		remove: method(),
	},
	ticks: {
		configure: { gives: ["settle", "change", "rename", "remove"] },
		work: { gives: ["begin"] },
	},
});
