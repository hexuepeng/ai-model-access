import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { ApiError, api } from "../api";
import { useSession } from "../session";

const PRODUCT_NAME = "FDE-AI大模型平台";
const MIN_PASSWORD_LENGTH = 8;
const MAX_PASSWORD_LENGTH = 128;

type Mode = "login" | "register" | "reset";

const messageOf = (problem: unknown, fallback: string) =>
  problem instanceof ApiError ? problem.message : fallback;

/** Runs a form submission, keeping its busy flag and the error to show. */
function useSubmit(action: () => Promise<void>, fallback: string) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (problem) {
      setError(messageOf(problem, fallback));
    } finally {
      setBusy(false);
    }
  };
  return { submit, busy, error, setError };
}

function Field(props: {
  label: string;
  type: string;
  value: string;
  onChange(value: string): void;
  autoComplete?: string;
  placeholder?: string;
  minLength?: number;
  maxLength?: number;
}) {
  const { label, onChange, ...input } = props;
  return (
    <label className="field">
      {label}
      <input
        required
        {...input}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  );
}

/**
 * The code input with its 发送验证码 button. After a send the button counts down the
 * cooldown the server also enforces, and the note says how long the code lasts.
 */
function CodeField(props: {
  email: string;
  purpose: "register" | "reset";
  value: string;
  onChange(value: string): void;
  onError(message: string): void;
}) {
  const [cooldown, setCooldown] = useState(0);
  const [note, setNote] = useState("");

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => setCooldown(cooldown - 1), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  const send = async () => {
    props.onError("");
    try {
      const sent = await api<{
        cooldownSeconds: number;
        expiresInMinutes: number;
      }>("/api/auth/verification-codes", {
        body: { email: props.email, purpose: props.purpose },
      });
      setCooldown(sent.cooldownSeconds);
      setNote(`验证码已发送，${sent.expiresInMinutes} 分钟内有效。`);
    } catch (problem) {
      props.onError(messageOf(problem, "验证码发送失败，请稍后重试"));
    }
  };

  return (
    <>
      <div className="code-row">
        <Field
          label="验证码"
          type="text"
          autoComplete="one-time-code"
          value={props.value}
          onChange={props.onChange}
        />
        <button
          className="button"
          type="button"
          disabled={cooldown > 0}
          onClick={send}
        >
          {cooldown > 0 ? `${cooldown} 秒后可重新发送` : "发送验证码"}
        </button>
      </div>
      {note && <p className="page-description">{note}</p>}
    </>
  );
}

function FormShell(props: {
  name: string;
  title: string;
  onSubmit(event: FormEvent): void;
  error: string;
  notice?: string;
  children: ReactNode;
}) {
  return (
    <form
      className="login-form"
      aria-label={props.name}
      onSubmit={props.onSubmit}
    >
      <h2>{props.title}</h2>
      {props.notice && <p className="notice">{props.notice}</p>}
      {props.children}
      {props.error && (
        <p className="notice warning" role="alert">
          {props.error}
        </p>
      )}
    </form>
  );
}

function LoginForm({ go, notice }: { go(mode: Mode): void; notice?: string }) {
  const { login } = useSession();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const form = useSubmit(() => login(email, password), "登录失败，请稍后重试");

  return (
    <FormShell
      name="用户登录"
      title="登录控制台"
      onSubmit={form.submit}
      error={form.error}
      notice={notice}
    >
      <Field
        label="邮箱"
        type="email"
        autoComplete="username"
        value={email}
        onChange={setEmail}
      />
      <Field
        label="密码"
        type="password"
        autoComplete="current-password"
        maxLength={MAX_PASSWORD_LENGTH}
        value={password}
        onChange={setPassword}
      />
      <button className="button primary" type="submit" disabled={form.busy}>
        用户登录
      </button>
      <p className="form-links">
        <button
          className="link-button"
          type="button"
          onClick={() => go("register")}
        >
          注册
        </button>
        <button
          className="link-button"
          type="button"
          onClick={() => go("reset")}
        >
          忘记密码
        </button>
      </p>
      <p className="page-description">
        <a href="/admin">运营入口</a>
      </p>
    </FormShell>
  );
}

function RegisterForm({ go }: { go(mode: Mode): void }) {
  const { register } = useSession();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const form = useSubmit(
    () => register(email, password, code),
    "注册失败，请稍后重试",
  );

  return (
    <FormShell
      name="注册"
      title="注册开发者账户"
      onSubmit={form.submit}
      error={form.error}
    >
      <Field
        label="邮箱"
        type="email"
        autoComplete="username"
        value={email}
        onChange={setEmail}
      />
      <Field
        label="密码"
        type="password"
        autoComplete="new-password"
        placeholder={`至少 ${MIN_PASSWORD_LENGTH} 个字符`}
        minLength={MIN_PASSWORD_LENGTH}
        maxLength={MAX_PASSWORD_LENGTH}
        value={password}
        onChange={setPassword}
      />
      <CodeField
        email={email}
        purpose="register"
        value={code}
        onChange={setCode}
        onError={form.setError}
      />
      <button className="button primary" type="submit" disabled={form.busy}>
        注册
      </button>
      <p className="form-links">
        <button
          className="link-button"
          type="button"
          onClick={() => go("login")}
        >
          返回登录
        </button>
      </p>
    </FormShell>
  );
}

function ResetForm({ go, onDone }: { go(mode: Mode): void; onDone(): void }) {
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const form = useSubmit(async () => {
    await api("/api/auth/password-reset", {
      body: { email, code, newPassword },
    });
    onDone();
  }, "重置失败，请稍后重试");

  return (
    <FormShell
      name="重置密码"
      title="重置密码"
      onSubmit={form.submit}
      error={form.error}
    >
      <Field
        label="邮箱"
        type="email"
        autoComplete="username"
        value={email}
        onChange={setEmail}
      />
      <CodeField
        email={email}
        purpose="reset"
        value={code}
        onChange={setCode}
        onError={form.setError}
      />
      <Field
        label="新密码"
        type="password"
        autoComplete="new-password"
        placeholder={`至少 ${MIN_PASSWORD_LENGTH} 个字符`}
        minLength={MIN_PASSWORD_LENGTH}
        maxLength={MAX_PASSWORD_LENGTH}
        value={newPassword}
        onChange={setNewPassword}
      />
      <button className="button primary" type="submit" disabled={form.busy}>
        重置密码
      </button>
      <p className="form-links">
        <button
          className="link-button"
          type="button"
          onClick={() => go("login")}
        >
          返回登录
        </button>
      </p>
    </FormShell>
  );
}

/**
 * The public home: marketing on the left; on the right the login form, registration or
 * password reset. A developer who is already logged in (arriving through 访问官网) keeps
 * the session and gets a way back in.
 */
export function LandingPage() {
  const { account } = useSession();
  const [mode, setMode] = useState<Mode>("login");
  const [notice, setNotice] = useState<string | undefined>();
  const go = (next: Mode) => {
    setNotice(undefined);
    setMode(next);
  };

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
        ) : mode === "register" ? (
          <RegisterForm go={go} />
        ) : mode === "reset" ? (
          <ResetForm
            go={go}
            onDone={() => {
              setMode("login");
              setNotice("密码已重置，请用新密码登录。");
            }}
          />
        ) : (
          <LoginForm go={go} notice={notice} />
        )}
      </section>
    </div>
  );
}
