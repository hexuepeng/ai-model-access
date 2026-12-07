import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { upstreamEnvNames, type Catalog } from "@ama/catalog";
import { fromRepoRoot } from "@ama/env";
import { GENERATED_MASTER_KEY_FILE } from "./connection";
import { startMockUpstream, type MockUpstream } from "./mock-upstream";

const PACKAGE_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const VENV_DIR = join(PACKAGE_DIR, ".venv");
const REQUIREMENTS = join(PACKAGE_DIR, "requirements.txt");
const WINDOWS = process.platform === "win32";
const VENV_BIN_DIR = join(VENV_DIR, WINDOWS ? "Scripts" : "bin");
const LITELLM_BIN = join(VENV_BIN_DIR, WINDOWS ? "litellm.exe" : "litellm");
const VENV_PYTHON = join(VENV_BIN_DIR, WINDOWS ? "python.exe" : "python");
const VENV_PIP = join(VENV_BIN_DIR, WINDOWS ? "pip.exe" : "pip");
const STAMP_FILE = ".requirements-sha256";

type Env = Record<string, string | undefined>;

// LiteLLM's `proxy` extra depends on this separately licensed package. The proxy runs
// without it, so it is removed: only MIT-licensed LiteLLM code stays installed (ADR-0001).
const ENTERPRISE_PACKAGE = "litellm-enterprise";

function requirementsStamp(): string {
  return createHash("sha256")
    .update(readFileSync(REQUIREMENTS))
    .update(`\nwithout ${ENTERPRISE_PACKAGE}\n`)
    .digest("hex");
}

function stampPath(): string {
  return join(VENV_DIR, STAMP_FILE);
}

/** True when the separately licensed LiteLLM enterprise package is in the virtualenv. */
export function enterprisePackageInstalled(): boolean {
  if (!existsSync(VENV_PIP)) return false;
  const shown = spawnSync(VENV_PIP, ["show", "--quiet", ENTERPRISE_PACKAGE], {
    stdio: "ignore",
  });
  return shown.status === 0;
}

function runChecked(command: string, args: string[]): void {
  const result = spawnSync(command, args, {
    stdio: ["ignore", "ignore", "inherit"],
  });
  if (result.status !== 0) {
    throw new Error(
      `${command} ${args.join(" ")} failed. LiteLLM Proxy needs Python 3.12 with the venv module.`,
    );
  }
}

function venvUsable(): boolean {
  if (!existsSync(VENV_PYTHON) || !existsSync(LITELLM_BIN)) return false;
  const result = spawnSync(VENV_PYTHON, ["-c", "import sys"], {
    stdio: "ignore",
  });
  return result.status === 0;
}

function stampMatches(wanted: string): boolean {
  return (
    existsSync(stampPath()) && readFileSync(stampPath(), "utf8") === wanted
  );
}

/**
 * Drops the ready stamp before uninstalling, so a crash cannot leave a stamp that
 * claims the virtualenv is ready while the enterprise package is still installed.
 */
function ensureEnterpriseAbsent(log: (line: string) => void): void {
  if (!enterprisePackageInstalled()) return;
  rmSync(stampPath(), { force: true });
  log(
    `正在卸载 ${ENTERPRISE_PACKAGE}。Proxy 只保留 MIT 许可的 LiteLLM，不使用企业包。`,
  );
  spawnSync(VENV_PIP, ["uninstall", "--yes", "--quiet", ENTERPRISE_PACKAGE], {
    stdio: ["ignore", "ignore", "inherit"],
  });
  if (enterprisePackageInstalled()) {
    throw new Error(
      `${ENTERPRISE_PACKAGE} is still installed. Refusing to treat the virtualenv as ready.`,
    );
  }
}

function installPinned(log: (line: string) => void): void {
  log(
    "正在按固定版本准备 LiteLLM Proxy 的 Python 虚拟环境（首次或依赖变更时需要一两分钟）…",
  );
  rmSync(VENV_DIR, { recursive: true, force: true });
  runChecked(WINDOWS ? "python" : "python3", ["-m", "venv", VENV_DIR]);
  // requirements.txt is a complete pin. --no-deps stops the [proxy] extra from
  // pulling the proprietary enterprise package back in during install.
  runChecked(VENV_PIP, [
    "install",
    "--disable-pip-version-check",
    "--no-deps",
    "--require-virtualenv",
    "--requirement",
    REQUIREMENTS,
  ]);
  if (!existsSync(LITELLM_BIN)) {
    throw new Error("litellm was not installed from the pinned requirements.");
  }
}

/**
 * Installs the pinned interpreter when the stamp does not match.
 * A stamp or cache hit still removes litellm-enterprise before returning.
 * The stamp is written only after that package is confirmed absent.
 */
export function prepareLitellm(
  log: (line: string) => void = console.log,
): string {
  const wanted = requirementsStamp();
  if (!stampMatches(wanted) || !venvUsable()) installPinned(log);
  ensureEnterpriseAbsent(log);
  if (!venvUsable() || enterprisePackageInstalled()) {
    throw new Error(
      "The LiteLLM virtualenv is not usable without the enterprise package.",
    );
  }
  writeFileSync(stampPath(), wanted);
  return LITELLM_BIN;
}

/**
 * The litellm binary, when prepare has already finished.
 * Does not install, upgrade, or uninstall packages.
 */
export function requirePreparedLitellm(): string {
  const wanted = requirementsStamp();
  if (!stampMatches(wanted) || !venvUsable()) {
    throw new Error(
      "推理网关的 Python 环境还没准备好。先运行 pnpm gateway:prepare。启动过程不会安装或升级依赖。",
    );
  }
  if (enterprisePackageInstalled()) {
    throw new Error(
      `${ENTERPRISE_PACKAGE} is installed. Refusing to start. Run pnpm gateway:prepare; it removes that package before the proxy is allowed to start.`,
    );
  }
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
}

/**
 * Starts LiteLLM Proxy on loopback for the catalog. A model whose upstream variables are
 * not set is routed to a local mock upstream, so everything works with no 供应商密钥.
 */
export async function startGateway(
  options: GatewayOptions,
): Promise<RunningGateway> {
  const env = options.env ?? process.env;
  const bin = requirePreparedLitellm();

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
