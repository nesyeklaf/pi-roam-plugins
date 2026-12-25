import {
	awaitWithContext,
	type Context,
	contribute,
	defineFacet,
	type PersonId,
	reportError,
	sleep,
	until,
} from "@earendil-works/pi-roam/v1";
import { type ConversationKey, conversationId, conversationKey, inputAuthor } from "@earendil-works/pi-roam/v1/harness";
import { chord, defineExtension, GenerationTask, hook, WorkerRuntime } from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins, SessionHarness, SessionSettings } from "@earendil-works/pi-roam/v1/worker/harness";
import { branches, Checkout, released } from "./plugin.ts";

const RETRY_MS = 2000;

export default defineFacet((host) => {
	contribute(host, branches.id("gate"), (self) => {
		const { session } = self.registry(WorkerRuntime).value;
		const settings = self.registry(SessionSettings);
		const harness = self.registry(SessionHarness);

		/** Who wrote to the main conversation last: the choice of their start screen may be on its way. */
		async function lastPerson(main: ConversationKey, context: Context): Promise<PersonId | undefined> {
			const found = await harness.value?.durable.conversation(conversationId(main), context);
			const page = await found?.entries({ order: "descending" }, 100, undefined, context);
			for (const entry of page?.items ?? []) {
				const author = inputAuthor(entry);
				if (author?.kind === "person") return author.person;
			}
			return undefined;
		}

		/** Waits until the agent may work, and answers the folder the session was moved to, if it was. */
		async function mayWork(context: Context): Promise<string | undefined> {
			const now = settings.value;
			if (!now?.known) throw new Error("branches: the session's settings are not known yet");
			const person = await lastPerson(now.main, context);
			const { status, location } = await chord(async (ctx) => {
				const checkout = await ctx.get(Checkout, { session });
				const { begin } = checkout;
				if (!begin) throw new Error("branches: no access to the session's checkout");
				const ask = () => begin(person === undefined ? {} : { person }, ctx);
				let answer = await ask();
				while (!released(answer.status)) {
					await until(checkout.status, released, ctx);
					answer = await ask();
				}
				return answer;
			}, context);
			// The server knows of a move before this process does. Tools start where these settings say.
			await until(
				settings,
				(next) =>
					next?.known === true &&
					next.location?.machine === location?.machine &&
					next.location?.folder === location?.folder,
				context,
			);
			return status.kind === "done" ? location?.folder : undefined;
		}

		const hold = hook(GenerationTask, {
			async beforeRequest({ messages }, api, context) {
				let folder: string | undefined;
				// Durable skips a hook that throws, and the agent would run in the wrong folder: only an abort leaves here.
				for (let failures = 0; ; failures++) {
					try {
						folder = await mayWork(context);
						break;
					} catch (error) {
						context.abortSignal?.throwIfAborted();
						if (failures === 0) reportError("branches: the agent waits, its folder is not known", error);
						await awaitWithContext(sleep(RETRY_MS, context), context);
					}
				}
				const now = settings.value;
				if (folder === undefined || !now?.known || conversationKey(api.conversationId) !== now.main)
					return undefined;
				// The prompt of a run that waited was made before the move.
				const prompt = JSON.stringify(messages.filter(({ role }) => role === "system"));
				if (prompt.includes(JSON.stringify(folder).slice(1, -1))) return undefined;
				const content = `The session was moved to ${folder} before you started. Your tools run there. Ignore any other working directory named above.`;
				return { messages: [...messages, { role: "user" as const, content, timestamp: api.now() }] };
			},
		});

		self.contribute(HarnessPlugins, [defineExtension({ name: branches.id("gate"), hooks: [hold] })]);
		return {};
	});
});
