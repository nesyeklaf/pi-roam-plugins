import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { Components, componentOf, requestForm } from "@earendil-works/pi-roam/v1/web";
import { ModelPicker } from "@earendil-works/pi-roam/v1/web/providers";
import { Picker } from "./picker.tsx";
import { Approval, messages } from "./plugin.ts";

export default defineFacet((_host, self) => {
	self.contribute(Components, [componentOf(ModelPicker, Picker, { replaces: true })]);
	requestForm(self, Approval);
	self.contribute(Translations, messages.translations);
});
