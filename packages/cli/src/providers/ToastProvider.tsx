import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  type ActiveToast,
  DEFAULT_TOAST_DURATION,
  Toast,
  type ToastOptions,
} from "../components/toast/index.ts";

export interface ToastContextValue {
  show: (options: ToastOptions) => void;
  dismiss: () => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export function useToast(): ToastContextValue {
  const value = useContext(ToastContext);
  if (!value) {
    throw new Error("useToast must be used within a ToastProvider");
  }
  return value;
}

export interface ToastProviderProps {
  children: ReactNode;
}

export function ToastProvider({ children }: ToastProviderProps) {
  const [currentToast, setCurrentToast] = useState<ActiveToast | null>(null);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const nextIdRef = useRef(0);

  const clearTimer = useCallback(() => {
    if (timeoutRef.current !== null) {
      clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
  }, []);

  const dismiss = useCallback(() => {
    clearTimer();
    setCurrentToast(null);
  }, [clearTimer]);

  const show = useCallback(
    (options: ToastOptions) => {
      const duration = options.duration ?? DEFAULT_TOAST_DURATION;
      const variant = options.variant ?? "info";

      clearTimer();

      nextIdRef.current += 1;
      setCurrentToast({
        id: nextIdRef.current,
        message: options.message,
        title: options.title,
        variant,
        duration,
      });

      if (duration > 0) {
        const timer = setTimeout(() => {
          timeoutRef.current = null;
          setCurrentToast(null);
        }, duration);
        timer.unref?.();
        timeoutRef.current = timer;
      }
    },
    [clearTimer],
  );

  useEffect(() => clearTimer, [clearTimer]);

  const value = useMemo<ToastContextValue>(
    () => ({ show, dismiss }),
    [show, dismiss],
  );

  return (
    <ToastContext.Provider value={value}>
      {children}
      <Toast toast={currentToast} />
    </ToastContext.Provider>
  );
}
