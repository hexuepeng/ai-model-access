import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { ApiError, api, type Account } from "./api";

interface Session {
  /** `undefined` while the session is being checked, `null` when nobody is logged in. */
  account: Account | null | undefined;
  login(email: string, password: string): Promise<void>;
  logout(): Promise<void>;
}

const SessionContext = createContext<Session | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [account, setAccount] = useState<Account | null | undefined>(undefined);

  useEffect(() => {
    api<Account>("/api/account").then(setAccount, (error) => {
      if (error instanceof ApiError && error.status === 401) setAccount(null);
      else throw error;
    });
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    const result = await api<{ account: Account }>("/api/auth/login", {
      body: { email, password },
    });
    setAccount(result.account);
  }, []);

  const logout = useCallback(async () => {
    await api("/api/auth/logout", { method: "POST" });
    setAccount(null);
  }, []);

  const session = useMemo(
    () => ({ account, login, logout }),
    [account, login, logout],
  );
  return (
    <SessionContext.Provider value={session}>
      {children}
    </SessionContext.Provider>
  );
}

export function useSession(): Session {
  const session = useContext(SessionContext);
  if (!session) throw new Error("useSession needs a SessionProvider");
  return session;
}
