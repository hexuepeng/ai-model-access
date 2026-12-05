import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { upstreamEnvNames, type Catalog } from "@ama/catalog";
import { fromRepoRoot } from "@ama/env";
import { GENERATED_MASTER_KEY_FILE } from "./connection";
import { startMockUpstream, type MockUpstream } from "./mock-upstream";

const PACKAGE_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const VENV_DIR = join(PACKAGE_DIR, ".venv");
const REQUIREMENTS = join(PACKAGE_DIR, "requirements.txt");
const LITELLM_BIN = join(VENV_DIR, "bin", "litellm");

type Env = Record<string, string | undefined>;

// LiteLLM's `proxy` extra depends on this separately licensed package. The proxy runs
// without it, so it is removed: only MIT-licensed LiteLLM code stays installed (ADR-0001).
const ENTERPRISE_PACKAGE = "litellm-enterprise";

/** True when the separately licensed LiteLLM enterprise package is in the virtualenv. */
export function enterprisePackageInstalled(): boolean {
  const pip = join(VENV_DIR, "bin", "pip");
  const shown = spawnSync(pip, ["show", "--quiet", ENTERPRISE_PACKAGE], {
    stdio: "ignore",
  });
  return shown.status === 0;
}

/**
 * Installs the pinned LiteLLM Proxy into a private virtualenv the first time, and again
 * whenever `requirements.txt` changes, then removes the enterprise package.
 */
export function ensureLitellm(
  log: (line: string) => void = console.log,
): string {
  const wanted = createHash("sha256")
    .update(readFileSync(REQUIREMENTS))
    .update(`without ${ENTERPRISE_PACKAGE}`)
    .digest("hex");
  const stamp = join(VENV_DIR, ".requirements-sha256");
  if (
    existsSync(LITELLM_BIN) &&
    existsSync(stamp) &&
    readFileSync(stamp, "utf8") === wanted
  ) {
    return LITELLM_BIN;
  }
  log("正在为 LiteLLM Proxy 准备 Python 虚拟环境（首次需要一两分钟）…");
  const run = (command: string, args: string[]) => {
    const result = spawnSync(command, args, {
      stdio: ["ignore", "ignore", "inherit"],
    });
    if (result.status !== 0) {
      throw new Error(
        `${command} ${args.join(" ")} failed. LiteLLM Proxy needs Python 3.10+ with the venv module.`,
      );
    }
  };
  run("python3", ["-m", "venv", VENV_DIR]);
  run(join(VENV_DIR, "bin", "pip"), [
    "install",
    "--quiet",
    "--requirement",
    REQUIREMENTS,
  ]);
  run(join(VENV_DIR, "bin", "pip"), [
    "uninstall",
    "--quiet",
    "--yes",
    ENTERPRISE_PACKAGE,
  ]);
  writeFileSync(stamp, wanted);
  return LITELLM_BIN;
}

/**
 * LiteLLM's configuration for the catalog. Secrets stay in the environment: the file holds
 * only `os.environ/…` references, so it is safe to leave on disk.
 */
export function litellmConfig(
  catalog: Catalog,
  upstreamModels: Record<string, string>,
) {
  return {
    model_list: catalog.models.map((model) => {
      const names = upstreamEnvNames(model);
      return {
        model_name: model.id,
        litellm_params: {
          model: upstreamModels[model.id],
          api_base: `os.environ/${names.baseUrl}`,
          api_key: `os.environ/${names.apiKey}`,
        },
      };
    }),
    general_settings: { master_key: "os.environ/LITELLM_MASTER_KEY" },
  };
}

export interface RunningGateway {
  baseUrl: string;
  masterKey: string;
  /** 调用标识 that are served by the local mock upstream rather than a configured one. */
  mockedModels: string[];
  stop(): Promise<void>;
}

export interface GatewayOptions {
  catalog: Catalog;
  port: number;
  env?: Env;
  mockUpstreamPort?: number;
  /** Where to leave a generated master key; defaults to the shared runtime file. */
  masterKeyFile?: string;
  configFile?: string;
  log?: (line: string) => void;
}

/**
 * Starts LiteLLM Proxy on loopback for the catalog. A model whose upstream variables are
 * not set is routed to a local mock upstream, so everything works with no 供应商密钥.
 */
export async function startGateway(
  options: GatewayOptions,
): Promise<RunningGateway> {
  const env = options.env ?? process.env;
  const log = options.log ?? console.log;
  const bin = ensureLitellm(log);

  const childEnv: Env = { ...env };
  const upstreamModels: Record<string, string> = {};
  const mockedModels: string[] = [];
  let mock: MockUpstream | undefined;
  for (const model of options.catalog.models) {
    const names = upstreamEnvNames(model);
    if (!env[names.baseUrl]) {
      mock ??= await startMockUpstream(options.mockUpstreamPort ?? 0);
      childEnv[names.baseUrl] = mock.url;
      childEnv[names.apiKey] = "mock-upstream-no-secret";
      mockedModels.push(model.id);
    }
    // A bare upstream model name means an OpenAI-compatible upstream; "provider/model" is passed through.
    const upstreamModel =
      (!mockedModels.includes(model.id) && env[names.model]) ||
      model.upstream.mockModel;
    upstreamModels[model.id] = upstreamModel.includes("/")
      ? upstreamModel
      : `openai/${upstreamModel}`;
  }

  let masterKey = env.LITELLM_MASTER_KEY;
  if (!masterKey) {
    masterKey = `sk-${randomBytes(24).toString("base64url")}`;
    const file = options.masterKeyFile ?? GENERATED_MASTER_KEY_FILE;
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, masterKey, { mode: 0o600 });
  }
  childEnv.LITELLM_MASTER_KEY = masterKey;

  const configFile =
    options.configFile ?? fromRepoRoot("data/litellm.config.json");
  mkdirSync(dirname(configFile), { recursive: true });
  // JSON is valid YAML, which is what LiteLLM reads.
  writeFileSync(
    configFile,
    JSON.stringify(litellmConfig(options.catalog, upstreamModels), null, 2),
  );

  const child: ChildProcess = spawn(
    bin,
    [
      "--config",
      configFile,
      "--host",
      "127.0.0.1",
      "--port",
      String(options.port),
    ],
    { env: childEnv as NodeJS.ProcessEnv, stdio: ["ignore", "pipe", "pipe"] },
  );
  let output = "";
  const capture = (chunk: Buffer) => {
    output = (output + chunk.toString()).slice(-4000);
  };
  child.stdout?.on("data", capture);
  child.stderr?.on("data", capture);

  const stop = async () => {
    if (child.exitCode === null) {
      const exited = new Promise((done) => child.once("exit", done));
      child.kill("SIGTERM");
      await exited;
    }
    await mock?.close();
  };

  const baseUrl = `http://127.0.0.1:${options.port}`;
  const deadline = Date.now() + 90_000;
  for (;;) {
    if (child.exitCode !== null || Date.now() > deadline) {
      await stop();
      throw new Error(
        `LiteLLM Proxy did not become ready on ${baseUrl}:\n${output}`,
      );
    }
    const alive = await fetch(`${baseUrl}/health/liveliness`).then(
      (response) => response.ok,
      () => false,
    );
    if (alive) break;
    await new Promise((wait) => setTimeout(wait, 250));
  }
  return { baseUrl, masterKey, mockedModels, stop };
}
