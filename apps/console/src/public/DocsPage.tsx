/** Our own help and integration docs, at /docs. */
export function DocsPage() {
  const endpoint = `${window.location.origin}/v1/chat/completions`;
  return (
    <article className="doc-page">
      <p className="eyebrow">Docs</p>
      <h1>帮助与接入文档</h1>
      <p>
        AI
        模型接入平台（暂名）是一个练习项目：充值是模拟充值，不收取真实资金；也不出具税务发票。
      </p>

      <h2 id="integration">接入文档</h2>
      <p>
        在控制台创建一把 API 密钥（明文只显示一次），然后用它调用 OpenAI
        兼容的对话接口。<code>model</code> 填模型目录里的调用标识。
      </p>
      <pre>{`curl ${endpoint} \\
  -H "Authorization: Bearer <你的 API 密钥>" \\
  -H "Content-Type: application/json" \\
  -d '{"model":"<调用标识>","messages":[{"role":"user","content":"你好"}],"max_tokens":256}'`}</pre>
      <p>
        计费规则是「先预占、后结算」：发起调用时按预估费用预占，模型应答后按实际用量结算，多预占的部分回到可用余额；调用失败不扣费。
        用量页导出的 CSV
        里，费用列是精确到四位小数的元，用来和账本对账；页面上仍显示两位小数。
      </p>

      <h2 id="help">帮助</h2>
      <p>
        <strong>余额、预占、可用分别是什么？</strong>
        余额是已入账的预付总额；预占是为进行中的调用暂时扣留的金额；可用 = 余额
        − 预占。
      </p>
      <p>
        <strong>密钥明文丢了怎么办？</strong>
        平台不保存明文，无法找回。请删除这把密钥后重新创建。
      </p>
    </article>
  );
}
