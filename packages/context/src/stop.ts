/** Ending a generation without a provider request, proven in `test/dispatch.test.ts`. */
import type { Context } from "@earendil-works/pi-roam/v1";
import type { Harness, TaskId } from "@earendil-works/pi-roam/v1/worker";

/** Never returns: returning, or an ordinary throw, lets the host send the request. */
export async function stopTask(
	durable: Pick<Harness, "abortTask"> | undefined,
	taskId: TaskId,
	context: Context,
): Promise<never> {
	const signal = context.abortSignal!;
	try {
		// The hook's own context: abortTask also waits for this invocation, so only the abort itself can end the wait.
		if (!durable) throw new Error("harness not available");
		await durable.abortTask(taskId, context);
	} catch (error) {
		if (!signal.aborted) console.warn("Pi Context: could not cancel the request", error);
	}
	// A failed cancel holds the request until a person aborts.
	if (!signal.aborted) await new Promise((resolve) => signal.addEventListener("abort", resolve, { once: true }));
	throw signal.reason;
}
