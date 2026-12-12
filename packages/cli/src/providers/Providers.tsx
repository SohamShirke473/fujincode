import type { ReactNode } from "react";
import { ToastProvider } from "./ToastProvider.tsx";

export interface ProvidersProps {
  children: ReactNode;
}

export function Providers({ children }: ProvidersProps) {
  return <ToastProvider>{children}</ToastProvider>;
}
