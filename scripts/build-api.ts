import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const outfile = join(repoRoot, "apps/api/dist/server.js");

await build({
  absWorkingDir: repoRoot,
  entryPoints: ["apps/api/src/server.ts"],
  outfile,
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  sourcemap: true,
  legalComments: "none",
  plugins: [
    {
      name: "external-npm",
      setup(pluginBuild) {
        pluginBuild.onResolve({ filter: /^[^.]/ }, (args) => {
          if (args.path.startsWith("@ama/")) return null;
          return { path: args.path, external: true };
        });
      },
    },
  ],
});

const port = await new Promise<number>((resolvePort, reject) => {
  const probe = createServer();
  probe.once("error", reject);
  probe.listen(0, "127.0.0.1", () => {
    const address = probe.address();
    if (address === null || typeof address === "string") {
      probe.close();
      reject(new Error("could not allocate a port"));
      return;
    }
    const chosen = address.port;
    probe.close(() => resolvePort(chosen));
  });
});

const dir = mkdtempSync(join(tmpdir(), "ama-api-build-"));
const child = spawn(process.execPath, [outfile], {
  cwd: repoRoot,
  env: {
    ...process.env,
    PORT: String(port),
    DATABASE_PATH: join(dir, "app.sqlite"),
  },
  stdio: ["ignore", "pipe", "pipe"],
});
let output = "";
const capture = (chunk: Buffer) => {
  output = (output + chunk.toString()).slice(-4000);
};
child.stdout?.on("data", capture);
child.stderr?.on("data", capture);

const deadline = Date.now() + 20_000;
let ok = false;
try {
  for (;;) {
    if (child.exitCode !== null || Date.now() > deadline) break;
    const alive = await fetch(`http://127.0.0.1:${port}/healthz`).then(
      (response) => response.ok,
      () => false,
    );
    if (alive) {
      ok = true;
      break;
    }
    await new Promise((wait) => setTimeout(wait, 200));
  }
} finally {
  if (child.exitCode === null) {
    const exited = new Promise((done) => child.once("exit", done));
    child.kill("SIGTERM");
    await exited;
  }
  rmSync(dir, { recursive: true, force: true });
}

if (!ok) {
  console.error(output);
  throw new Error("The API bundle did not serve /healthz.");
}

console.log(`API bundle served /healthz from ${outfile}`);
