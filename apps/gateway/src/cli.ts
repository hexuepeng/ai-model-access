import { loadCatalog } from "@ama/catalog";
import { fromRepoRoot, loadDotEnv } from "@ama/env";
import { gatewayConnection } from "./connection";
import {
  enterprisePackageInstalled,
  prepareLitellm,
  startGateway,
} from "./litellm";
import { runSmoke } from "./smoke";

loadDotEnv();
const catalog = loadCatalog(
  fromRepoRoot(process.env.MODEL_CATALOG_PATH || "./catalog/practice.json"),
);
const connection = gatewayConnection();
const command = process.argv[2];

const localGateway = ["127.0.0.1", "localhost"].includes(
  new URL(connection.baseUrl).hostname,
);

if (command === "prepare") {
  prepareLitellm();
  if (enterprisePackageInstalled()) {
    console.error("litellm-enterprise 仍在虚拟环境中，拒绝把环境标为就绪。");
    process.exit(1);
  }
  console.log(
    "LiteLLM Proxy 的 Python 环境已就绪（未安装 litellm-enterprise）。",
  );
  process.exit(0);
}

if (command === "smoke") {
  const results = await runSmoke(catalog, connection);
  for (const result of results) {
    console.log(
      `${result.ok ? "通过" : "失败"}  ${result.model}  ${result.detail}`,
    );
  }
  process.exit(
    results.length > 0 && results.every((result) => result.ok) ? 0 : 1,
  );
}

if (command === "dev") {
  if (localGateway) prepareLitellm();
} else if (command !== "start") {
  console.error("Usage: gateway <prepare|dev|start|smoke>");
  process.exit(1);
}

const url = new URL(connection.baseUrl);
if (!localGateway) {
  // The operator runs LiteLLM elsewhere; there is nothing to start here.
  console.log(
    `推理网关由运营部署在 ${connection.baseUrl}，本机不启动 LiteLLM Proxy。`,
  );
  setInterval(() => {}, 1 << 30);
} else {
  const gateway = await startGateway({
    catalog,
    port: Number(url.port || 80),
    mockUpstreamPort: Number(process.env.MOCK_UPSTREAM_PORT || 4010),
  });
  console.log(`LiteLLM Proxy 已就绪：${gateway.baseUrl}（仅本机可访问）`);
  console.log(
    gateway.mockedModels.length
      ? `未配置上游、由本地 mock 上游应答的模型：${gateway.mockedModels.join("、")}`
      : "所有模型都已指向运营配置的上游。",
  );
  const shutdown = () => void gateway.stop().then(() => process.exit(0));
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const)
    process.on(signal, shutdown);
}
