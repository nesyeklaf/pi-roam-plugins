import { Button } from "@earendil-works/elanor-react";
import { defineFacet, sessionOf, Translations } from "@earendil-works/pi-roam/v1";
import { CodingApp } from "@earendil-works/pi-roam/v1/coding";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { createPortal, LinkIcon, useMessages } from "@earendil-works/pi-roam/v1/web";
import { CodingRailActions, CodingRailSections, type RailRow } from "@earendil-works/pi-roam/v1/web/coding";
import { useEffect, useState } from "react";
import styles from "./link.module.css";

import { links, messages } from "./plugin.ts";

// Page memory only. Do not retain successful clipboard contents or store URLs in settings.
type Result = { kind: "copied" } | { kind: "manual"; url: string };
const listeners = new Set<(result: Result) => void>();
function show(result: Result) {
	for (const receive of listeners) receive(result);
}

function Feedback() {
	const [result, set] = useState<Result | null>(null);
	useEffect(() => {
		listeners.add(set);
		return () => {
			listeners.delete(set);
		};
	}, []);
	const { t } = useMessages(messages);
	useEffect(() => {
		if (result?.kind !== "copied") return;
		const timer = setTimeout(() => set(null), 2000);
		return () => clearTimeout(timer);
	}, [result]);
	if (!result) return null;
	return createPortal(
		result.kind === "copied" ? (
			<output className={styles.notice} data-session-link-copied="">
				{t("copied")}
			</output>
		) : (
			<div className={styles.notice} data-session-link-manual="">
				<label>
					{t("manual")}
					<input
						type="text"
						readOnly
						value={result.url}
						onFocus={(e) => e.currentTarget.select()}
						onClick={(e) => e.currentTarget.select()}
					/>
				</label>
				<Button type="button" density="compact" hierarchy="secondary" onClick={() => set(null)}>
					{t("close")}
				</Button>
			</div>
		),
		document.body,
	);
}

function isSession(row: RailRow) {
	return row.kind === "workspace" && row.workspaceKind === SessionWorkspace.name && row.presence.kind === "present";
}

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	// The native row menu owns the click. The header only hosts feedback after the menu closes.
	self.contribute(CodingRailSections, [
		{ slot: "header", part: links.id("feedback"), order: 80, component: Feedback },
	]);
	self.contribute(CodingRailActions, [
		{
			id: links.id("copy"),
			title: messages.message("copy"),
			icon: LinkIcon,
			order: 70,
			appliesTo: isSession,
			async run(row) {
				if (!isSession(row)) return;
				// Roam's arrival route resolves ancestry on open. Pinned rows can have partial paths.
				// Use only the Pi origin, never an invite URL, current query, public base or focused session.
				const url = new URL(`/at/w/${encodeURIComponent(sessionOf(row.workspace))}`, location.origin);
				url.searchParams.set("app", CodingApp);

				try {
					await navigator.clipboard.writeText(url.href);
				} catch {
					show({ kind: "manual", url: url.href });
					return;
				}
				show({ kind: "copied" });
			},
		},
	]);
});
