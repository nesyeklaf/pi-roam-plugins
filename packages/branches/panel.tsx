import { Button, Input, SegmentedControl } from "@earendil-works/elanor-react";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useId, useState } from "react";
import styles from "./branches.module.css";
import { type Choice, type Look, messages, type Ref, type Status } from "./plugin.ts";

/** The most branches drawn: a search finds the rest. */
const SHOWN = 60;

type Base = NonNullable<Choice["create"]>["base"];
const keyOf = ({ remote, name }: { readonly remote: string; readonly name: string }) => `${remote} ${name}`;

/**
 * The branches to choose from, and a new one. `onChoose` gets `undefined` for the folder as it is: the branch there now.
 */
export function BranchList({
	look,
	choice,
	note,
	error,
	disabled,
	onChoose,
}: {
	readonly look: Look;
	readonly choice: Choice | undefined;
	readonly note?: string;
	readonly error: string | undefined;
	readonly disabled: boolean;
	readonly onChoose: (choice: Choice | undefined) => void;
}) {
	const { t } = useMessages(messages);
	const bare = look.repository === "";
	const [where, setWhere] = useState<Choice["where"]>(
		choice?.where ?? (look.linked || bare ? "worktree" : "repository"),
	);
	const [query, setQuery] = useState("");
	const [base, setBase] = useState<Base>(null);
	const baseId = useId();

	const name = query.trim();
	const local = new Set(look.refs.filter((ref) => ref.remote === "").map((ref) => ref.name));
	// A remote's branch shows once, and only until there is a local one.
	const seen = new Set(local);
	const all = look.refs.filter((ref) => ref.remote === "" || (!seen.has(ref.name) && seen.add(ref.name)));
	const words = name.toLowerCase().split(/\s+/);
	const found = all.filter((ref) => words.every((word) => ref.name.toLowerCase().includes(word)));
	const exact = all.some((ref) => ref.name === name);
	const makes = name !== "" && !exact;

	function pick(ref: Ref) {
		if (ref.path === look.root) return onChoose(undefined);
		// Git has a branch in one checkout only: where it is, is where it opens.
		const at = ref.path === "" ? where : ref.path === look.repository ? "repository" : "worktree";
		onChoose({ where: at, branch: ref.name, create: null });
	}

	return (
		<div className={styles.panel}>
			<SegmentedControl.Root<Choice["where"]>
				aria-label={t("title")}
				className={styles.where}
				onValueChange={([next]) => next && setWhere(next)}
				value={[where]}
			>
				<SegmentedControl.Item data-where="repository" disabled={bare} value="repository">
					{t("repository")}
				</SegmentedControl.Item>
				<SegmentedControl.Item data-where="worktree" value="worktree">
					{t("worktree")}
				</SegmentedControl.Item>
			</SegmentedControl.Root>
			{bare ? <p className={styles.quiet}>{t("bareHint")}</p> : null}
			<Input
				aria-label={t("search")}
				autoComplete="off"
				data-branches-search=""
				maxLength={250}
				onChange={(event) => setQuery(event.currentTarget.value)}
				placeholder={t("search")}
				spellCheck={false}
				value={query}
			/>
			<div className={styles.results}>
				{makes ? (
					<div className={styles.create}>
						{where === "worktree" ? (
							<>
								<label className={styles.quiet} htmlFor={baseId}>
									{t("base")}
								</label>
								<select
									data-branches-base=""
									id={baseId}
									onChange={({ currentTarget }) =>
										setBase(look.refs.find((ref) => keyOf(ref) === currentTarget.value) ?? null)
									}
									value={base ? keyOf(base) : ""}
								>
									<option value="">{look.remote ? t("baseDefault", look.remote) : t("baseHead")}</option>
									{look.refs.map((ref) => (
										<option key={keyOf(ref)} value={keyOf(ref)}>
											{ref.remote ? `${ref.remote}/${ref.name}` : ref.name}
										</option>
									))}
								</select>
							</>
						) : (
							<p className={styles.quiet}>{t("fromCurrent", look.repositoryBranch || t("detached"))}</p>
						)}
						<Button
							data-branches-create=""
							disabled={disabled}
							onClick={() =>
								onChoose({
									where,
									branch: name,
									create: {
										base: where === "worktree" && base ? { name: base.name, remote: base.remote } : null,
									},
								})
							}
						>
							{t("create", name)}
						</Button>
					</div>
				) : null}
				<ul className={styles.list}>
					{found.slice(0, SHOWN).map((ref) => (
						<li key={keyOf(ref)}>
							<button
								aria-current={(choice ? choice.branch === ref.name : ref.path === look.root) || undefined}
								data-branches-ref={ref.name}
								disabled={disabled}
								onClick={() => pick(ref)}
								type="button"
							>
								<span className={styles.name}>{ref.name}</span>
								<span className={styles.quiet}>
									{ref.remote ||
										(ref.path === ""
											? ""
											: t(
													ref.path === look.root
														? "current"
														: ref.path === look.repository
															? "opensRepository"
															: "opensWorktree",
												))}
								</span>
							</button>
						</li>
					))}
				</ul>
				{found.length === 0 && !makes ? <p className={styles.quiet}>{t("none")}</p> : null}
				{look.more ? <p className={styles.quiet}>{t("more")}</p> : null}
			</div>
			{error ? (
				<p className={styles.error} role="alert">
					{error}
				</p>
			) : null}
			{note ? <p className={styles.quiet}>{note}</p> : null}
		</div>
	);
}

export type Act = "rename" | "remove";

/**
 * What can be done with the checked-out branch, below `children` (the branches to choose from): rename it, or remove
 * its worktree. Each asks first, in the place of the list.
 */
export function Current({
	children,
	look,
	disabled,
	error,
	open,
	setOpen,
	onRename,
	onRemove,
	onFolder,
}: {
	readonly open: Act | undefined;
	readonly setOpen: (open: Act | undefined) => void;
	readonly children: ReactNode;
	readonly look: Look;
	readonly disabled: boolean;
	readonly error: string | undefined;
	readonly onRename: (to: string) => void;
	readonly onRemove: () => void;
	readonly onFolder: (() => void) | undefined;
}) {
	const { t } = useMessages(messages);
	const [name, setName] = useState(look.branch);
	const removable = look.linked && look.repository !== "";
	const failure = error ? (
		<p className={styles.error} role="alert">
			{error}
		</p>
	) : null;
	if (open === "rename")
		return (
			<form
				className={styles.panel}
				onSubmit={(event) => {
					event.preventDefault();
					onRename(name.trim());
				}}
			>
				<b>{t("renameTitle", look.branch)}</b>
				<Input
					aria-label={t("newName")}
					autoFocus
					data-branches-name=""
					maxLength={250}
					onChange={(event) => setName(event.currentTarget.value)}
					spellCheck={false}
					value={name}
				/>
				<p className={styles.quiet}>{t("renameHint")}</p>
				{failure}
				<div className={styles.buttons}>
					<Button
						data-branches-act="rename-now"
						disabled={disabled || name.trim() === "" || name.trim() === look.branch}
						type="submit"
					>
						{t("save")}
					</Button>
					<Button onClick={() => setOpen(undefined)} type="button" hierarchy="tertiary">
						{t("back")}
					</Button>
				</div>
			</form>
		);
	if (open === "remove" && removable)
		return (
			<div className={styles.panel}>
				<b>{t("removeTitle", look.branch || t("detached"))}</b>
				<p className={styles.quiet}>{t("removeText", look.root)}</p>
				{failure}
				<div className={styles.buttons}>
					<Button data-branches-act="remove-now" semantic="negative" disabled={disabled} onClick={onRemove}>
						{t("removeNow")}
					</Button>
					<Button onClick={() => setOpen(undefined)} hierarchy="tertiary">
						{t("back")}
					</Button>
				</div>
			</div>
		);
	return (
		<>
			{children}
			{look.branch === "" && !removable && !onFolder ? null : (
				<div className={styles.buttons}>
					{look.branch === "" ? null : (
						<Button data-branches-act="rename" hierarchy="tertiary" onClick={() => setOpen("rename")}>
							{t("rename")}
						</Button>
					)}
					{removable ? (
						<Button data-branches-act="remove" hierarchy="tertiary" onClick={() => setOpen("remove")}>
							{t("remove")}
						</Button>
					) : null}
					{onFolder ? <ChangeFolder onClick={onFolder} /> : null}
				</div>
			)}
		</>
	);
}

/** Opens the folders the session can move to, in a Git repository or not. */
export function ChangeFolder({ onClick }: { readonly onClick: () => void }) {
	const { t } = useMessages(messages);
	return (
		<Button data-branches-act="folder" hierarchy="tertiary" onClick={onClick}>
			{t("folder")}
		</Button>
	);
}

/** Why the agent waits, and what a person can decide. */
export function Waiting({
	status,
	disabled,
	error,
	onSettle,
	onOther,
}: {
	readonly status: Status;
	readonly disabled: boolean;
	readonly error: string | undefined;
	readonly onSettle: ((use: Choice | "folder" | "stop") => void) | undefined;
	readonly onOther: (() => void) | undefined;
}) {
	const { t } = useMessages(messages);
	if (status.kind === "free" || status.kind === "done") return null;
	const { choice } = status;
	if (status.kind === "working")
		return (
			<div className={styles.panel} aria-live="polite">
				<b>{status.what === "remove" ? t("removing") : t("working", choice.branch)}</b>
				<p className={styles.quiet}>{t("waits")}</p>
			</div>
		);
	const failed = status.kind === "failed";
	return (
		<div className={styles.panel} data-branches-waiting={status.kind} role="alert">
			<b>{failed ? t("failedTitle", choice.branch) : t("askTitle")}</b>
			{failed ? <pre className={styles.said}>{t.render(status.why)}</pre> : null}
			<p className={styles.quiet}>{failed ? t("failedText") : t("askText", choice.branch)}</p>
			{onSettle ? (
				<div className={styles.stack}>
					<Button
						data-branches-settle="choice"
						hierarchy="primary"
						disabled={disabled}
						onClick={() => onSettle(choice)}
					>
						{failed ? t("retry") : t(choice.where === "worktree" ? "useWorktree" : "useBranch", choice.branch)}
					</Button>
					{onOther ? (
						<Button data-branches-settle="other" disabled={disabled} onClick={onOther} hierarchy="secondary">
							{t("other")}
						</Button>
					) : null}
					<Button
						data-branches-settle="folder"
						disabled={disabled}
						onClick={() => onSettle("folder")}
						hierarchy="secondary"
					>
						{t("asIs")}
					</Button>
					<Button
						data-branches-settle="stop"
						disabled={disabled}
						onClick={() => onSettle("stop")}
						hierarchy="tertiary"
					>
						{t("cancel")}
					</Button>
					<p className={styles.quiet}>{t("cancelHint")}</p>
				</div>
			) : (
				<p className={styles.quiet}>{t("readOnly")}</p>
			)}
			{error ? <p className={styles.error}>{error}</p> : null}
		</div>
	);
}
