import {
  createContext,
  useCallback,
  useContext,
  useState,
  type ReactNode,
} from "react";

const TOAST_MS = 2600;
const ToastContext = createContext<((message: string) => void) | null>(null);

/** Shows short confirmations top-right. Only say what actually happened. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<{ id: number; message: string }[]>([]);

  const toast = useCallback((message: string) => {
    const id = Date.now() + Math.random();
    setToasts((current) => [...current, { id, message }]);
    setTimeout(
      () => setToasts((current) => current.filter((item) => item.id !== id)),
      TOAST_MS,
    );
  }, []);

  return (
    <ToastContext.Provider value={toast}>
      {children}
      <div
        className="toast-region"
        role="status"
        aria-live="polite"
        aria-label="提示"
      >
        {toasts.map((item) => (
          <div className="toast" key={item.id}>
            {item.message}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): (message: string) => void {
  const toast = useContext(ToastContext);
  if (!toast) throw new Error("useToast needs a ToastProvider");
  return toast;
}
