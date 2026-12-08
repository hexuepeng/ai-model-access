import { useEffect, useState } from "react";

interface CatalogModel {
  id: string;
  displayName: string;
  type: string;
}

/** Our own help and integration docs, at /docs. Public, and only about this practice app. */
export function DocsPage() {
  const endpoint = `${window.location.origin}/v1/chat/completions`;
  const [models, setModels] = useState<CatalogModel[]>([]);

  useEffect(() => {
    void fetch("/api/catalog")
      .then((response) => response.json())
      .then((body: { models: CatalogModel[] }) => setModels(body.models))
      .catch(() => undefined);
  }, []);

  const exampleModel =
    models.find((model) => model.type === "chat")?.id ?? "ama-chat-standard";
  const sample = `curl ${endpoint} \\
  -H "Authorization: Bearer <你的 API 密钥>" \\
  -H "Content-Type: application/json" \\
  -d '{"model":"${exampleModel}","messages":[{"role":"user","content":"你好"}]}'`;

  return (
    <article className="doc-page">
      <p className="eyebrow">Docs</p>
      <h1>帮助与接入文档</h1>
      <p>
        AI
        FDE-AI大模型平台是一个练习项目。充值是模拟充值，不收取真实资金。这里不出具税务发票，也没有真实实名认证。
      </p>

      <h2 id="integration">接入文档</h2>
      <h3>拿到平台密钥</h3>
      <p>
        登录控制台，打开「API
        密钥」，填写名称后创建。明文只在创建成功时出现一次，平台不保存明文。请立刻复制并自行保管。
      </p>
      <h3>调用地址</h3>
      <p>
        对话接口是 <code>{endpoint}</code>。请求体带 <code>model</code> 和{" "}
        <code>messages</code>。不要打开流式：本练习目录里的模型不支持{" "}
        <code>stream</code>。
      </p>
      <h3>练习目录里的调用标识</h3>
      <p>
        这些标识来自公开的 <code>GET /api/catalog</code>
        ，帮助页不需要登录。接口只返回名称、标识和类型，没有上游地址或密钥。
      </p>
      <ul aria-label="调用标识">
        {models.map((model) => (
          <li key={model.id}>
            {model.displayName}：<code>{model.id}</code>
          </li>
        ))}
      </ul>
      <h3>示例</h3>
      <pre data-testid="docs-sample">{sample}</pre>
      <p>
        把 <code>&lt;你的 API 密钥&gt;</code>{" "}
        换成你刚创建的明文。这只是占位符，文档里没有真实密钥。
      </p>
      <h3>常见错误</h3>
      <ul>
        <li>可用余额不足：预占被拒绝，不会记一笔消费。</li>
        <li>
          API 密钥无效，或 API
          密钥已停用：请检查密钥是否复制完整、是否被关闭或删除。
        </li>
        <li>模型不存在：请使用模型目录里的调用标识，不要自造一个名字。</li>
      </ul>
      <h3>计费</h3>
      <p>
        计费规则是「先预占、后结算」。发起调用时按预估费用预占，模型应答后按实际用量结算，多预占的部分回到可用余额；调用失败不扣费。金额在内部是元
        × 10000 的整数。界面展示两位小数；费用只在最终金额上舍入一次。
      </p>
      <h3>幂等键</h3>
      <p>
        创建密钥、模拟充值、兑换优惠券、提交开票申请这些写请求要带{" "}
        <code>Idempotency-Key</code>
        。同一个键再发一次，返回第一次的结果，不会重复入账或重复创建。
      </p>
      <h3>导出文件</h3>
      <p>用量页的「导出明细」下载 CSV。表头是：</p>
      <p>
        时间、模型、调用标识、密钥名称、输入 Token、输出
        Token、折扣、费用（元）、状态。
      </p>
      <p>费用（元）是四位小数，用来和账本对账。页面上仍显示两位小数。</p>

      <h2 id="help">帮助</h2>
      <p>
        <strong>充值会扣真钱吗？</strong>
        不会。模拟充值只改练习账本，不收取真实资金。
      </p>
      <p>
        <strong>余额、预占、可用分别是什么？</strong>
        余额是已入账的预付总额；预占是为进行中的调用暂时扣留的金额；可用 = 余额
        − 预占。
      </p>
      <p>
        <strong>密钥明文丢了怎么办？</strong>
        平台不保存明文，无法找回。请删除这把密钥后重新创建。
      </p>
      <p>
        <strong>发票申请会开出税务发票吗？</strong>
        不会。练习环境只记录开票申请，状态只有「已提交」，不出具税务发票，也没有票面文件。
      </p>
      <p>
        <strong>需要实名认证吗？</strong>
        不需要。这里没有真实实名认证，未认证也不影响开票申请和其它控制台功能。
      </p>
    </article>
  );
}
