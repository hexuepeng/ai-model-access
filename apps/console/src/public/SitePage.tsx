import { useSession } from "../session";

/** The public home page. Opening it never changes the console session. */
export function SitePage() {
  const { account } = useSession();
  return (
    <div className="public-page">
      <div className="public-card">
        <h1>AI 模型接入平台（暂名）</h1>
        <p>
          一个面向开发者的模型调用与预付费控制台。这是练习项目，充值为模拟充值，不收取真实资金。
        </p>
        <a className="button primary" href="/">
          {account ? "进入控制台" : "登录"}
        </a>
        <a href="/docs">帮助与接入文档</a>
      </div>
    </div>
  );
}
