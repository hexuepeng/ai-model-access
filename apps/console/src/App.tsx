import { DocsPage } from "./public/DocsPage";
import { LoginPage } from "./public/LoginPage";
import { SitePage } from "./public/SitePage";
import { useSession } from "./session";
import { ConsoleShell } from "./shell/ConsoleShell";

/** `/docs` and `/site` are public pages; everything else is the console behind the session. */
export function App() {
  const { account } = useSession();
  const path = window.location.pathname.replace(/\/+$/, "");

  if (path === "/docs") return <DocsPage />;
  if (account === undefined) return null;
  if (path === "/site") return <SitePage />;
  return account ? <ConsoleShell account={account} /> : <LoginPage />;
}
