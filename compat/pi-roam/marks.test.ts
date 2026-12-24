// Never open a real profile: only the SDK-owned test server supplies the database path.
import assert from "node:assert/strict";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	MyMarks,
} from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	owner,
	testServer,
	thingsStore,
} from "@earendil-works/pi-roam/v1/testing";

it(
	"Threads retains private marks across source replacement and rollback",
	{ timeout: 120000 },
	async () => {
		const original = process.env.PI_ORIGINAL_THREADS;
		assert.ok(
			original,
			"Set PI_ORIGINAL_THREADS to the original plugin directory",
		);
		const fork = resolve(import.meta.dirname, "../../threads");
		const start = (plugin: string, dataDir?: string) =>
			testServer(
				{
					plugins: [plugin],
					leaveOut: process.platform === "win32" ? ["ssh"] : [],
					...(dataDir ? { dataDir } : {}),
				},
				context,
			);
		let server = await start(original);
		try {
			const me = await owner(server, context);
			const things = await thingsStore(server.host, context);
			const row = await things.makeWorkspace(
				{
					kind: SessionWorkspace.name,
					workspace: things.pi,
					input: {},
					name: "Migration",
					by: { kind: "person", person: me.person },
				},
				context,
			);
			const mark = "dbachelder.threads.filed";
			async function set(value: string) {
				const client = await server.client(me, context);
				const marks = await client.get(MyMarks, {}, context);
				await marks.set({ workspace: row, row, mark, value }, context);
			}
			function read() {
				const db = new DatabaseSync(
					join(server.dataDir, "server", "store.sqlite"),
					{ readOnly: true },
				);
				try {
					const table = db
						.prepare(
							`SELECT name FROM sqlite_master WHERE type='table' AND name LIKE '%marks'`,
						)
						.all()
						.find((r) => String(r.name).endsWith("things.marks"));
					assert.ok(table);
					const data = db
						.prepare(
							`SELECT value FROM "${String(table.name).replaceAll('"', '""')}" WHERE person=? AND row=? AND mark=?`,
						)
						.get(me.person, row, mark);
					assert.ok(data);
					return JSON.parse(String(data.value));
				} finally {
					db.close();
				}
			}
			await set("snoozed");
			const dir = server.dataDir;
			await server.stop(context);
			server = await start(fork, dir);
			assert.equal(read(), "snoozed");
			await set("settled");
			await server.stop(context);
			server = await start(original, dir);
			assert.equal(read(), "settled");
		} finally {
			await server.close(context);
		}
	},
);
