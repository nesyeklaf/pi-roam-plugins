import { plugin } from "@earendil-works/pi-roam/v1";

export const extension = plugin("eysen.__slug__");
export const messages = extension.messages({
	en: { title: "__title__" },
	de: { title: "__title__" },
});
