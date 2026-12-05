import { useEffect, useMemo, useState } from "react";
import { api, type ModelView } from "../api";
import { Modal } from "../ui/Modal";
import { EmptyState, PageHeader } from "../ui/Page";
import { useToast } from "../ui/Toast";

const ALL = "";

function compactTokens(count: number): string {
  return count >= 1000 ? `${Math.round(count / 1000)}K` : String(count);
}

const statusLabel = (model: ModelView) =>
  model.callable ? "可调用" : "暂不可用";

function ModelDetail({
  model,
  onClose,
}: {
  model: ModelView;
  onClose(): void;
}) {
  const toast = useToast();
  const copyId = async () => {
    await navigator.clipboard.writeText(model.id);
    toast(`调用标识已复制：${model.id}`);
  };
  // Shown in catalog order; prices only for the entries the catalog actually has.
  const facts: [string, string][] = [
    ["供应商", model.provider],
    ["类型", model.typeLabel],
    ["调用标识", model.id],
    ["上下文窗口", `${model.contextWindow.toLocaleString("zh-CN")} Token`],
    ["流式调用", model.supportsStreaming ? "支持" : "不支持"],
    ["计费来源", model.billingSource],
    ["平台可调用状态", statusLabel(model)],
    [
      "当前最优折扣",
      model.discount
        ? `${model.discount.label}（${model.discount.code}）`
        : "当前没有适用的折扣，按目录价计费",
    ],
    ["输入价格", `¥${model.listPrice.input.display} / 百万 Token`],
    ["输出价格", `¥${model.listPrice.output.display} / 百万 Token`],
  ];

  return (
    <Modal title={model.displayName} onClose={onClose} wide>
      <dl className="facts">
        {facts.map(([term, value]) => (
          <div className="fact" key={term}>
            <dt>{term}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <div className="modal-actions">
        <button className="button" onClick={copyId}>
          复制调用标识
        </button>
        <button className="button primary" onClick={onClose}>
          关闭
        </button>
      </div>
    </Modal>
  );
}

/** 模型市场: everything shown here, filters included, is derived from the 模型目录. */
export function ModelsPage() {
  const [models, setModels] = useState<ModelView[] | undefined>();
  const [query, setQuery] = useState("");
  const [type, setType] = useState(ALL);
  const [provider, setProvider] = useState(ALL);
  const [openId, setOpenId] = useState<string | undefined>();

  useEffect(() => {
    api<{ models: ModelView[] }>("/api/models").then((result) =>
      setModels(result.models),
    );
  }, []);

  const all = useMemo(() => models ?? [], [models]);
  const types = useMemo(
    () => [...new Map(all.map((model) => [model.type, model.typeLabel]))],
    [all],
  );
  const providers = useMemo(
    () => [...new Set(all.map((model) => model.provider))],
    [all],
  );
  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return all.filter(
      (model) =>
        (type === ALL || model.type === type) &&
        (provider === ALL || model.provider === provider) &&
        [model.displayName, model.id, model.provider].some((text) =>
          text.toLowerCase().includes(needle),
        ),
    );
  }, [all, query, type, provider]);
  const open = all.find((model) => model.id === openId);

  return (
    <>
      <PageHeader
        eyebrow="Models"
        title="模型市场"
        description="浏览可调用的模型、调用标识与目录价。"
      />
      <div className="toolbar">
        <input
          className="search"
          type="search"
          placeholder="搜索模型、调用标识或供应商"
          aria-label="搜索模型、调用标识或供应商"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <div className="segmented" role="group" aria-label="模型类型">
          {[[ALL, "全部"] as const, ...types].map(([value, label]) => (
            <button
              key={value}
              aria-pressed={value === type}
              onClick={() => setType(value)}
            >
              {label}
            </button>
          ))}
        </div>
        <select
          className="select"
          aria-label="供应商"
          value={provider}
          onChange={(event) => setProvider(event.target.value)}
        >
          <option value={ALL}>全部供应商</option>
          {providers.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
        <span className="toolbar-count" data-testid="model-count">
          显示 {shown.length} / {all.length}
        </span>
      </div>

      <section className="content-section">
        {models && all.length === 0 && <EmptyState title="暂无可调用模型" />}
        {all.length > 0 && shown.length === 0 && (
          <EmptyState title="没有匹配的模型">
            换一个关键词，或清除筛选条件。
          </EmptyState>
        )}
        <ul className="model-list" aria-label="模型列表">
          {shown.map((model) => (
            <li className="model-row" key={model.id}>
              <span className="model-icon" aria-hidden="true">
                {model.typeLabel.charAt(0)}
              </span>
              <button
                className="model-main"
                onClick={() => setOpenId(model.id)}
              >
                <span className="model-name">
                  {model.displayName}
                  {model.discount && (
                    <span className="discount-badge">
                      {model.discount.label}
                    </span>
                  )}
                </span>
                <span className="model-meta">
                  {model.provider} · {model.id}
                </span>
              </button>
              <span className="model-tags">
                {model.capabilities.map((capability) => (
                  <span className="tag" key={capability}>
                    {capability}
                  </span>
                ))}
              </span>
              <span className="model-context">
                {compactTokens(model.contextWindow)}
              </span>
              <span className="model-price" data-testid="model-price">
                <span>输入 ¥{model.listPrice.input.display}</span>
                <span>输出 ¥{model.listPrice.output.display}</span>
                <small>每百万 Token</small>
              </span>
              <span
                className="model-status"
                data-testid="model-status"
                data-callable={model.callable}
              >
                <span className="status-dot" />
                {statusLabel(model)}
              </span>
              <span
                className="model-arrow"
                data-testid="model-arrow"
                aria-hidden="true"
              >
                ›
              </span>
            </li>
          ))}
        </ul>
      </section>
      {open && (
        <ModelDetail model={open} onClose={() => setOpenId(undefined)} />
      )}
    </>
  );
}
