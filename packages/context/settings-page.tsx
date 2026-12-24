/** The historian's model order, drawn after the tool switches in the Pi Context settings (`switchesPage`'s `more`). */
import { Button, Stack } from "@earendil-works/elanor-react";
import type { Context } from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	PickRow,
	RowHeading,
	RowList,
	RowNote,
	type ThingSettingsProps,
	useAction,
	useMessages,
	useWatch,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { MAX_MODELS } from "./contract.ts";
import { contextPlugin } from "./plugin.ts";
import css from "./settings-page.module.css";

export const settingsMessages = contextPlugin.messages(
	{
		en: {
			heading: "Background summary models",
			note: "Pi Context summarizes older work with a second model call. List up to three models per provider: they are tried in this order, no other model is called, and each call may use your quota with that provider. Without a list, the model of your session is used.",
			above: "A workspace's list replaces the list of the workspaces above it, separately for each provider.",
			add: "Add model",
			choose: "Choose",
			up: "Move up",
			remove: "Remove",
			upModel: (model: string) => `Move ${model} up`,
			removeModel: (model: string) => `Remove ${model}`,
			unavailable: "Not available. Pi Context skips it.",
			loading: "Loading models…",
		},
		de: {
			heading: "Modelle für Hintergrund-Zusammenfassungen",
			note: "Pi Context fasst ältere Arbeit mit einem zweiten Modellaufruf zusammen. Trage je Anbieter bis zu drei Modelle ein: Sie werden in dieser Reihenfolge versucht, andere Modelle werden nicht aufgerufen, und jeder Aufruf kann dein Kontingent bei diesem Anbieter verbrauchen. Ohne Liste wird das Modell deiner Sitzung verwendet.",
			above: "Die Liste eines Arbeitsbereichs ersetzt je Anbieter die Liste der übergeordneten Arbeitsbereiche.",
			add: "Modell hinzufügen",
			choose: "Auswählen",
			up: "Nach oben",
			remove: "Entfernen",
			upModel: (model: string) => `${model} nach oben`,
			removeModel: (model: string) => `${model} entfernen`,
			unavailable: "Nicht verfügbar. Pi Context überspringt es.",
			loading: "Modelle werden geladen…",
		},
	},
	"settings",
);

type Lists = readonly { readonly provider: string; readonly models: readonly string[] }[];
type Save = (args: { provider: string; models: string[] }, ctx: Context) => Promise<unknown>;

type Props = Pick<ThingSettingsProps, "held" | "readOnly" | "workspace">;

export function HistorianModels({ workspace, held, readOnly }: Props) {
	const { t } = useMessages(settingsMessages);
	// `switchesPage` hands its `more` the thing of any kind: these members are `ContextTools`'.
	const can = held.can as {
		readonly read?: { readonly historianModels: Parameters<typeof useWatch<Lists>>[0] };
		readonly edit?: { readonly setHistorianModels: Save };
	};
	const lists = useWatch(can.read?.historianModels);
	const offered = useSessionModels(workspace, "new");
	const save = readOnly ? undefined : can.edit?.setHistorianModels;
	const action = useAction(held);
	if (lists === undefined) return null;
	const rows = offered.kind === "ready" ? offered.rows : [];
	// A list whose provider is gone stays visible, so that it can be removed.
	const gone = lists.filter((list) => !rows.some((row) => row.provider === list.provider));
	const providers = [
		...rows,
		...(offered.kind === "ready" ? gone.map(({ provider }) => ({ provider, name: provider, models: [] })) : []),
	];
	const write = (provider: string, models: string[]) => {
		if (save) action.run((ctx) => save({ provider, models }, ctx));
	};
	return (
		<Stack align="stretch" data-historian-models gap="xxSmall">
			<RowHeading>{t("heading")}</RowHeading>
			<RowNote>{t("note")}</RowNote>
			<RowNote>{t("above")}</RowNote>
			{offered.kind === "loading" ? <RowNote>{t("loading")}</RowNote> : null}
			<ErrorLine
				text={
					offered.kind === "failed" ? offered.error : offered.kind === "unavailable" ? offered.why : action.error
				}
			/>
			{providers.map(({ provider, name, models }) => {
				const listed = lists.find((list) => list.provider === provider)?.models ?? [];
				const free = models.filter(({ model }) => !listed.includes(model));
				const canAdd = save !== undefined && listed.length < MAX_MODELS && free.length > 0;
				if (!listed.length && !canAdd) return null;
				return (
					<Stack align="stretch" className={css.list} data-provider={provider} gap="xxSmall" key={provider}>
						<RowHeading>{name}</RowHeading>
						<RowList>
							{listed.map((id, index) => {
								const known = models.find(({ model }) => model === id);
								const title = known?.name ?? id;
								return (
									<ValueRow
										control={
											save === undefined ? undefined : (
												<span className={css.controls}>
													{index === 0 ? null : (
														<Button
															aria-label={t("upModel", title)}
															density="compact"
															disabled={action.pending}
															hierarchy="tertiary"
															onClick={() =>
																write(provider, listed.toSpliced(index - 1, 2, id, listed[index - 1]!))
															}
														>
															{t("up")}
														</Button>
													)}
													<Button
														aria-label={t("removeModel", title)}
														density="compact"
														disabled={action.pending}
														hierarchy="tertiary"
														onClick={() => write(provider, listed.toSpliced(index, 1))}
													>
														{t("remove")}
													</Button>
												</span>
											)
										}
										data={{ "data-model": id }}
										description={known ? undefined : <span className={css.name}>{t("unavailable")}</span>}
										key={id}
										label={<span className={css.name}>{`${index + 1}. ${title}`}</span>}
									/>
								);
							})}
							{canAdd ? (
								<PickRow<string>
									label={t("add")}
									onPick={(model) => write(provider, [...listed, model])}
									options={free.map(({ model, name }) => ({ value: model, label: name }))}
									placeholder={t("choose")}
									value=""
								/>
							) : null}
						</RowList>
					</Stack>
				);
			})}
		</Stack>
	);
}
