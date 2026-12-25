import { plugin } from "@earendil-works/pi-roam/v1";

export const extension = plugin("roamkit.workbench");
export const messages = extension.messages({
	en: { title: "Workbench" },
	de: { title: "Workbench" },
});
