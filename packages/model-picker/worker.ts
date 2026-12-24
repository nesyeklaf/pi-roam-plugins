import {
	BACKGROUND_CONTEXT,
	type Context,
	contribute,
	defineFacet,
	type RequestId,
	reportError,
	SessionRequestWrites,
	until,
	withCancel,
} from "@earendil-works/pi-roam/v1";
import { conversationId, inputAuthor } from "@earendil-works/pi-roam/v1/harness";
import {
	chord,
	defineExtension,
	GenerationTask,
	hook,
	RequestSettled,
	type RequestSettledValue,
	raiseAsAgents,
	ToolTask,
	WorkerRuntime,
	withRequestInvocation,
} from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins, SessionHarness, SessionSettings } from "@earendil-works/pi-roam/v1/worker/harness";
import { fastSpeed } from "./capability.ts";
import { detailOf, reasonToAsk } from "./gate.ts";
import { Approval, BASE, DETAIL_MAX, type Mode, picker, SessionMode } from "./plugin.ts";

type Asked = { readonly request: RequestId; readonly detail: string };
const ASKED = picker.id("asked");

export const ULTRA_PROMPT =
	"Ultra is on: the person wants the most thorough result and accepts the extra usage. When parts of the work are " +
	"independent, delegate them to subagents without being asked, run them in parallel, and check their results " +
	"yourself before you answer. Do small or strictly sequential work directly.";

const OPENAI_APIS = new Set(["openai-responses", "openai-codex-responses"]);

/** `payload` on OpenAI's priority tier, or `undefined` where the model or its host has none. */
export function fastPayload(
	model: { readonly id: string; readonly api: string; readonly baseUrl: string },
	payload: unknown,
): Record<string, unknown> | undefined {
	if (!OPENAI_APIS.has(model.api) || fastSpeed(model.id) === undefined) return undefined;
	if (typeof payload !== "object" || payload === null || Array.isArray(payload)) return undefined;
	// A proxy or a compatible server speaks the same API but need not know the tier.
	if (!URL.canParse(model.baseUrl) || !/(^|\.)(openai|chatgpt)\.com$/.test(new URL(model.baseUrl).hostname))
		return undefined;
	return { ...payload, service_tier: "priority" };
}

export default defineFacet((host) => {
	contribute(host, picker.id("modes"), (self) => {
		const runtime = self.registry(WorkerRuntime).value;
		const settings = self.registry(SessionSettings);
		const harness = self.registry(SessionHarness);
		const { session } = runtime;

		/** Who wrote to the session last: their start screen choice applies to a session with no mode yet. */
		async function lastPerson(context: Context) {
			const now = settings.value;
			const open = harness.value;
			if (!now?.known || !open) return undefined;
			const main = await open.durable.conversation(conversationId(now.main), context);
			const page = await main?.entries({ order: "descending" }, 100, undefined, context);
			for (const entry of page?.items ?? []) {
				const author = inputAuthor(entry);
				if (author?.kind === "person") return author.person;
			}
			return undefined;
		}

		// Asked anew each time, not read from a held copy: a pick made just before a message must already count. If the
		// server doesn't answer this throws, and a throwing gate blocks the call.
		async function modeNow(context: Context): Promise<Mode> {
			const saved = await chord(async (ctx) => (await ctx.get(SessionMode, { session })).resolve!({}, ctx), context);
			if (saved) return saved;
			const person = await lastPerson(context);
			if (!person) return BASE;
			return (
				(await chord(
					async (ctx) => (await ctx.get(SessionMode, { session })).resolve!({ person }, ctx),
					context,
				)) ?? BASE
			);
		}

		async function withdraw(request: RequestId, context: Context) {
			try {
				await chord(
					async (ctx) => (await ctx.get(SessionRequestWrites, { session })).withdraw({ request }, ctx),
					context,
				);
			} catch {
				// Only the question stays open. The call is already decided.
			}
		}

		const speed = hook(GenerationTask, {
			async beforeProviderRequest({ model, payload }, _api, context) {
				const fast = fastPayload(model, payload);
				return fast && (await modeNow(context)).fast ? { payload: fast } : undefined;
			},
		});

		const gate = () =>
			hook(ToolTask, {
				async beforeTool(call, api, context) {
					// Nothing asks about it even in the strictest mode: no round trip.
					if (reasonToAsk("ask", call) === undefined && reasonToAsk("auto", call) === undefined) return undefined;
					const because = reasonToAsk((await modeNow(context)).permission, call);
					const detail = detailOf(call);
					const asked = await api.memo<Asked>(ASKED, context);
					if (because === undefined) {
						// The person loosened the permission while the call waited.
						if (asked) await withdraw(asked.request, context);
						return undefined;
					}
					if (asked && asked.detail !== detail)
						return { block: "The call changed after a person was asked about it." };
					if (detail.length > DETAIL_MAX)
						return { block: `This call is too long to show a person whole (${detail.length} characters).` };
					const settled = asked && (await api.readSignal(RequestSettled, asked.request, context));
					if (settled?.kind === "value")
						return allowed(settled.value) ? undefined : { block: refusal(settled.value) };

					const at = { conversationId: api.conversationId, callId: call.id, taskId: api.taskId };
					const input = { tool: call.name.slice(0, 200), detail, because };
					let receipt: Awaited<ReturnType<typeof raiseAsAgents>>;
					try {
						receipt = await raiseAsAgents(Approval, { input, why: because }, withRequestInvocation(at, context));
					} catch (error) {
						// While this plugin reloads, keep waiting on the question already asked.
						if (!asked) throw error;
						return { sleep: { signals: [RequestSettled.key(asked.request)] } };
					}
					if (!asked) await api.memo<Asked>(ASKED, { request: receipt.request, detail }, context);
					if (receipt.status !== "open" && receipt.status !== "resolved")
						return { block: refusal({ status: receipt.status }) };
					return { sleep: { signals: [RequestSettled.key(receipt.request)] } };
				},
			});

		const extension = () => [
			defineExtension({
				name: picker.id("modes"),
				hooks: [speed, gate()],
				sections: [
					{
						key: "ultra",
						async render({ conversationId: at, agent }, context) {
							const now = settings.value;
							// Subagents get the work, not the instruction to hand it on.
							if (!now?.known || conversationId(now.main) !== at || agent.thinkingLevel !== "max")
								return undefined;
							return (await modeNow(context)).ultra ? ULTRA_PROMPT : undefined;
						},
					},
				],
			}),
		];
		const extensions = self.writable(extension());
		self.contribute(HarnessPlugins, extensions);

		// Calls parked by the gate run it again when the installed hooks change: a new permission reinstalls them.
		self.open(
			async (context) => {
				const { context: life, cancel } = withCancel(BACKGROUND_CONTEXT);
				const held = runtime.host.hold(SessionMode, { session }, context);
				const follow = async () => {
					await until(held.state, (state) => state.kind === "live", life);
					let last = held.mode.value.permission;
					const watch = await held.mode.watch(life);
					watch.start(async (call) => {
						if (call.kind !== "value" || call.value.permission === last) return;
						last = call.value.permission;
						extensions.set(extension());
					});
				};
				follow().catch((error: unknown) => {
					if (life.abortSignal?.aborted !== true)
						reportError("model-picker: following the permission failed", error);
				});
				return { held, cancel };
			},
			({ held, cancel }) => {
				cancel();
				held.release();
			},
		);
	});
});

function allowed({ status, result }: RequestSettledValue) {
	return (
		status === "resolved" &&
		typeof result === "object" &&
		result !== null &&
		"allow" in result &&
		result.allow === true
	);
}

function refusal({ status }: Pick<RequestSettledValue, "status">) {
	if (status === "expired") return "Nobody approved this call in time.";
	if (status === "closed") return "The approval request was closed.";
	return "A person declined this call. Do not work around it; ask what they want instead.";
}
