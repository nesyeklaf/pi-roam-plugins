import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { Components, componentOf } from "@earendil-works/pi-roam/v1/web";
import { LocationCommand } from "@earendil-works/pi-roam/v1/web/sessions";
import { composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { BranchButton } from "./button.tsx";
import { LocationCommandView } from "./location-command.tsx";
import { branches, messages } from "./plugin.ts";

export default defineFacet((_host, self) => {
	self.contribute(Components, [componentOf(LocationCommand, LocationCommandView, { replaces: true })]);
	// Not `footer`: a phone shows two parts of that slot and puts the rest in a menu. Other plugins anchor buttons there
	// that would vanish, and a waiting agent's question must not sit in a menu.
	composerPart(self, { slot: "below", part: branches.id("branch"), component: BranchButton });
	self.contribute(Translations, messages.translations);
});
