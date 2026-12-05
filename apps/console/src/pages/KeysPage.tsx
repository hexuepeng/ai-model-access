import { useCallback, useEffect, useState } from "react";
import { api, type PlatformKey } from "../api";
import { Modal } from "../ui/Modal";
import { EmptyState, PageHeader } from "../ui/Page";
import { useToast } from "../ui/Toast";
import { CreateKeyDialog } from "./CreateKeyDialog";

const DEFAULT_LABEL = "平台默认";

export function KeysPage() {
  const toast = useToast();
  const [keys, setKeys] = useState<PlatformKey[] | undefined>();
  const [search, setSearch] = useState("");
  const [creating, setCreating] = useState(false);
  const [removing, setRemoving] = useState<PlatformKey | undefined>();

  const load = useCallback((query: string) => {
    const path = query.trim()
      ? `/api/keys?search=${encodeURIComponent(query.trim())}`
      : "/api/keys";
    return api<{ keys: PlatformKey[] }>(path).then((result) =>
      setKeys(result.keys),
    );
  }, []);

  useEffect(() => {
    void load(search);
  }, [load, search]);

  const toggle = async (key: PlatformKey) => {
    await api(`/api/keys/${key.id}`, {
      method: "PATCH",
      body: { enabled: key.status !== "enabled" },
    });
    await load(search);
  };

  const remove = async () => {
    if (!removing) return;
    await api(`/api/keys/${removing.id}`, { method: "DELETE" });
    setRemoving(undefined);
    toast("密钥已删除");
    await load(search);
  };

  const empty = keys?.length === 0;
  const createButton = (
    <button className="button primary" onClick={() => setCreating(true)}>
      创建 API 密钥
    </button>
  );

  return (
    <>
      <PageHeader
        eyebrow="API Keys"
        title="API 密钥"
        description="创建并管理用于调用模型的平台密钥。"
        actions={empty && !search.trim() ? undefined : createButton}
      />
      <p className="notice warning page-banner">
        密钥明文仅展示一次。请在创建时立即复制保存，关闭后无法再查看。
      </p>

      <div className="toolbar">
        <input
          className="search"
          placeholder="搜索密钥名称"
          aria-label="搜索密钥名称"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </div>

      <section className="content-section">
        {empty && !search.trim() && (
          <EmptyState title="还没有 API 密钥">{createButton}</EmptyState>
        )}
        {empty && search.trim() && <EmptyState title="没有匹配的密钥" />}
        {keys && keys.length > 0 && (
          <ul className="key-list" aria-label="API 密钥">
            {keys.map((key) => (
              <li className="key-row" key={key.id}>
                <span className="key-name">{key.name}</span>
                <span className="key-mask" data-testid="key-mask">
                  {key.mask}
                </span>
                <span>
                  {key.modelScope === "platform_default"
                    ? DEFAULT_LABEL
                    : key.modelScope}
                </span>
                <span>
                  {key.rateLimit === "platform_default"
                    ? DEFAULT_LABEL
                    : key.rateLimit}
                </span>
                <button
                  className="switch"
                  role="switch"
                  aria-checked={key.status === "enabled"}
                  aria-label={`启用 ${key.name}`}
                  onClick={() => toggle(key)}
                >
                  <span />
                </button>
                <span>
                  {key.expiresAt
                    ? new Date(key.expiresAt).toLocaleDateString("zh-CN")
                    : "长期有效"}
                </span>
                <button
                  className="link-button"
                  onClick={async () => {
                    await navigator.clipboard.writeText(key.id);
                    toast(`密钥标识已复制：${key.id}`);
                  }}
                >
                  复制密钥标识
                </button>
                <button
                  className="link-button danger"
                  onClick={() => setRemoving(key)}
                >
                  删除
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {creating && (
        <CreateKeyDialog
          onCreated={() => load(search)}
          onClose={() => {
            setCreating(false);
            void load(search);
          }}
        />
      )}
      {removing && (
        <Modal title="删除密钥" onClose={() => setRemoving(undefined)}>
          <p>
            确定删除密钥「{removing.name}
            」？删除后无法恢复，使用它的调用会被拒绝。
          </p>
          <div className="modal-actions">
            <button className="button" onClick={() => setRemoving(undefined)}>
              取消
            </button>
            <button className="button primary" onClick={remove}>
              删除密钥
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}
