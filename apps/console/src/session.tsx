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
  /** Registers with an emailed code; the new account is logged in straight away. */
  register(email: string, password: string, code: string): Promise<void>;
  logout(): Promise<void>;
  /** Drops the in-memory session after the server has already ended it. */
  abandon(): void;
}

const SessionContext = createContext<Session | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [account, setAccount] = useState<Account | null | undefined>(undefined);

  useEffect(() => {
    api<Account>("/api/account").then(setAccount, (error) => {
      if (
        error instanceof ApiError &&
        (error.status === 401 || error.status === 403)
      ) {
        setAccount(null);
      } else throw error;
    });
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    const result = await api<{ account: Account }>("/api/auth/login", {
      body: { email, password },
    });
    setAccount(result.account);
  }, []);

  const register = useCallback(
    async (email: string, password: string, code: string) => {
      const result = await api<{ account: Account }>("/api/auth/register", {
        body: { email, password, code },
      });
      setAccount(result.account);
    },
    [],
  );

  const logout = useCallback(async () => {
    await api("/api/auth/logout", { method: "POST" });
    setAccount(null);
  }, []);

  const abandon = useCallback(() => setAccount(null), []);

  const session = useMemo(
    () => ({ account, login, register, logout, abandon }),
    [account, login, register, logout, abandon],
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
