// Separate process: observe the real spawn options and handshake of the installed pi-env client.

import assert from "node:assert/strict";
import cp from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const env = join(process.argv[2], "pi-env");
const exe = join(env, "bin/pi-env-windows-x64/pi-env.exe");
const spawn = cp.spawn;
let observed = false;
cp.spawn = (program, args, options) => {
	if (program === exe) {
		assert.equal(options.windowsHide, true);
		observed = true;
	}
	return spawn(program, args, options);
};
syncBuiltinESMExports();
const { Connection } = await import(pathToFileURL(join(env, "dist/connection.js")));
const c = new Connection({ command: [exe] });
try {
	const info = await c.info(AbortSignal.timeout(10000));
	assert.equal(info.os, "windows");
	assert.ok(observed);
	console.log("pi-env: Windows handshake passed with windowsHide.");
} finally {
	await c.close();
}
