// The plugin on the page: the blocks of every transcript's answers, for the page's life (`web/fences-hold.tsx`); the
// agent's panel beside a session's transcript (`web/panel.tsx`); and its tools kind's switches in Settings.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { CheckRow, pageHold, ViewAgendaIcon } from "@earendil-works/pi-roam/v1/web";
import { switchesPage } from "@earendil-works/pi-roam/v1/web/harness";
import { composerPart, SessionParts, sidePart } from "@earendil-works/pi-roam/v1/web/transcript";
import { GENUI_SWITCHES, GenuiToolsKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { genuiPlugin } from "./plugin.ts";
import { DraftTarget } from "./web/composer.tsx";
import { FencesHold } from "./web/fences-hold.tsx";
import { PanelCommands, PanelPane, PanelView, panelRoute } from "./web/panel.tsx";

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	pageHold(self, FencesHold);
	composerPart(self, { slot: "below", part: genuiPlugin.id("draft"), component: DraftTarget });
	self.contribute(SessionParts, [
		sidePart({
			token: PanelPane,
			title: messages.message("panel"),
			icon: ViewAgendaIcon,
			component: PanelView,
			route: panelRoute,
			commands: PanelCommands,
		}),
	]);
	switchesPage(self, GenuiToolsKind, {
		makeRow: CheckRow,
		title: messages.message("kindTitle"),
		icon: ViewAgendaIcon,
		switches: GENUI_SWITCHES,
		note: messages.message("toolsNote"),
		hiddenLine: messages.message("toolsHidden"),
		labels: {
			guide: { label: messages.message("toolGuide"), line: messages.message("toolGuideLine") },
			validate: { label: messages.message("toolValidate") },
		},
	});
});
