import { useState, type FormEvent } from "react";
import { ApiError } from "../api";
import { useSession } from "../session";

const PRODUCT_NAME = "AI 模型接入平台（暂名）";

function LoginForm() {
  const { login } = useSession();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await login(email, password);
    } catch (problem) {
      setError(
        problem instanceof ApiError ? problem.message : "登录失败，请稍后重试",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="login-form" aria-label="用户登录" onSubmit={submit}>
      <h2>登录控制台</h2>
      <label className="field">
        邮箱
        <input
          type="email"
          autoComplete="username"
          required
          value={email}
          onChange={(event) => setEmail(event.target.value)}
        />
      </label>
      <label className="field">
        密码
        <input
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
      </label>
      {error && (
        <p className="notice warning" role="alert">
          {error}
        </p>
      )}
      <button className="button primary" type="submit" disabled={busy}>
        用户登录
      </button>
    </form>
  );
}

/**
 * The public home: marketing on the left, the login form on the right. A developer who is
 * already logged in (arriving through 访问官网) keeps the session and gets a way back in.
 */
export function LandingPage() {
  const { account } = useSession();

  return (
    <div className="landing">
      <section className="landing-hero" aria-label="产品介绍">
        <p className="landing-brand">{PRODUCT_NAME}</p>
        <p className="eyebrow">One key · many models</p>
        <h1>一把密钥，按量调用多个模型</h1>
        <p className="landing-lead">
          预付费钱包先预占、后结算，每一笔调用的用量与费用都查得到。
        </p>
        <ul className="landing-points">
          <li>OpenAI 兼容接口，换一个地址就能接入</li>
          <li>余额、预占、可用随时可见，不会扣成负数</li>
          <li>练习项目：充值是模拟充值，不收取真实资金</li>
        </ul>
        <a className="landing-docs" href="/docs">
          查看帮助与接入文档
        </a>
      </section>
      <section className="landing-form">
        {account ? (
          <div className="login-form">
            <h2>欢迎回来</h2>
            <p>已登录：{account.displayName}</p>
            <a className="button primary" href="/">
              进入控制台
            </a>
          </div>
        ) : (
          <LoginForm />
        )}
      </section>
    </div>
  );
}
