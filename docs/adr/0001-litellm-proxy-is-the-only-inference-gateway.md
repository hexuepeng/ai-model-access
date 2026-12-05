# 推理网关只用 LiteLLM Proxy（MIT 部分），New API 仅作本地参考

练习阶段就需要一个 OpenAI 兼容的**推理网关**。我们决定唯一的产品网关是 LiteLLM Proxy（`BerriAI/litellm`），并且只用它 MIT 许可的部分；练习期不另选临时网关，是为了避免练习选型与日后的正式方案不一致、到时被迫整栈替换（PRD v0.2 §4.4、§4.5，CEO 评审已拍板）。

## Considered Options

- **New API（`QuantumNous/new-api`）作网关或产品壳**：自带模型广场、渠道与用量日志，但许可证是 AGPL-3.0。不采用；只允许在本地运行，作为行为对照的参考实现。
- **练习期先用临时或自写网关**：不采用，原因见上。
- **用 LiteLLM 自带的 Admin UI 充当开发者控制台**：不采用；控制台由我方自建。

## Consequences

- LiteLLM 仓库的 `LICENSE` 把企业目录单独划给另一份许可。PRD 把这个目录写作 `enterprise/`；本文撰写时（2026-12-05）上游 `LICENSE` 指向的路径是 `litellm/enterprise/`。无论路径怎么变，规则不变：该目录下的任何功能在单独做完许可审阅之前都不启用。
- LiteLLM 的 pip 安装项 `litellm[proxy]` 会连带安装单独许可的 `litellm-enterprise` 包。Proxy 不依赖它也能运行，所以网关启动脚本在安装后把它卸载，并有测试保证它不在虚拟环境里：装进来的只有 MIT 许可的代码。升级 LiteLLM 版本时要重新确认这一点。
- **推理网关**的管理界面和主密钥不面向开发者；开发者手里只有**平台密钥**。
