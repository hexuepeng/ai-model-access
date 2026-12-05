import { useState, type FormEvent } from "react";
import { ApiError } from "../api";
import { useSession } from "../session";

export function LoginPage() {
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
    <div className="public-page">
      <form className="public-card" onSubmit={submit}>
        <h1>AI 模型接入平台（暂名）</h1>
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
          登录
        </button>
      </form>
    </div>
  );
}
