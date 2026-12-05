import { useRef, useState } from "react";
import { api, newIdempotencyKey, type PlatformKey } from "../api";
import { Modal } from "../ui/Modal";
import { useToast } from "../ui/Toast";

/**
 * The one create-key dialog. The overview page opens this same component; the plaintext
 * exists only in this dialog until it closes.
 */
export function CreateKeyDialog(props: { onClose(): void; onCreated(): void }) {
  const toast = useToast();
  const [name, setName] = useState("production-api");
  const [secret, setSecret] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const key = useRef(newIdempotencyKey());

  const create = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const result = await api<{ key: PlatformKey; secret?: string }>(
        "/api/keys",
        {
          body: { name },
          headers: { "Idempotency-Key": key.current },
        },
      );
      if (!result.secret) throw new Error("missing secret");
      setSecret(result.secret);
      props.onCreated();
    } finally {
      setBusy(false);
    }
  };

  if (secret) {
    return (
      <Modal title="密钥已创建" onClose={props.onClose}>
        <p className="notice warning">
          密钥明文仅展示一次。关闭后只能看到掩码，无法再查看。
        </p>
        <p className="key-secret" data-testid="key-secret">
          {secret}
        </p>
        <div className="modal-actions">
          <button
            className="button"
            onClick={async () => {
              await navigator.clipboard.writeText(secret);
              toast("密钥已复制");
            }}
          >
            复制密钥
          </button>
          <button className="button primary" onClick={props.onClose}>
            我已保存
          </button>
        </div>
      </Modal>
    );
  }

  return (
    <Modal title="创建 API 密钥" closeButton onClose={props.onClose}>
      <p>填写名称即可，其他配置将使用平台默认值。</p>
      <label className="field">
        密钥名称
        <input value={name} onChange={(event) => setName(event.target.value)} />
      </label>
      <div className="modal-actions">
        <button className="button" onClick={props.onClose}>
          取消
        </button>
        <button
          className="button primary"
          disabled={busy || !name.trim()}
          onClick={create}
        >
          创建密钥
        </button>
      </div>
    </Modal>
  );
}
