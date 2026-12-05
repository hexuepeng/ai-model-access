import { DocsPage } from "./public/DocsPage";
import { LandingPage } from "./public/LandingPage";
import { useSession } from "./session";
import { ConsoleShell } from "./shell/ConsoleShell";

/**
 * `/docs` and `/site` are public. `/site` is always the public home; `/` is the console
 * for a logged-in developer and the same public home, with its login form, for a visitor.
 */
export function App() {
  const { account } = useSession();
  const path = window.location.pathname.replace(/\/+$/, "");

  if (path === "/docs") return <DocsPage />;
  if (account === undefined) return null;
  if (path === "/site" || !account) return <LandingPage />;
  return <ConsoleShell account={account} />;
}
