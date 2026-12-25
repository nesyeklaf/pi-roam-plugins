import "./fonts.css";
import "./tokens.css";
import "./styles.css";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { messages } from "./plugin.ts";

/** The whole plugin is its stylesheet: the page links it in the head, so the look is there at the first paint. */
export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
});
