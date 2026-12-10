// Starts the Firebase Emulator Suite for a local full-stack run (see README: Local full-stack run).
// Builds the functions first, gives the emulator placeholder secrets, and applies the Windows
// workarounds (Java socket directory without spaces, longer function discovery timeout).
import { spawnSync, spawn } from "node:child_process";
import { mkdirSync } from "node:fs";

const run = (cmd, args) => {
  const r = spawnSync(cmd, args, { stdio: "inherit", shell: true });
  if (r.status !== 0) process.exit(r.status ?? 1);
};
run("node", ["tests/integration/prepare.mjs"]);
run("npm", ["--prefix", "functions", "run", "build"]);

const env = { ...process.env, FUNCTIONS_DISCOVERY_TIMEOUT: process.env.FUNCTIONS_DISCOVERY_TIMEOUT || "90" };
if (process.platform === "win32" && !env.JAVA_TOOL_OPTIONS) {
  mkdirSync("C:/jsock", { recursive: true });
  env.JAVA_TOOL_OPTIONS = "-Djdk.net.unixdomain.tmpdir=C:/jsock";
}
const child = spawn("npx", ["firebase", "emulators:start", "--only", "auth,firestore,functions,storage,hosting", "--project", "demo-super"],
  { stdio: "inherit", shell: true, env });
child.on("exit", (code) => process.exit(code ?? 0));
