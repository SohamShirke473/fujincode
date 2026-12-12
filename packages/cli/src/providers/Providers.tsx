import type { ReactNode } from "react";
import { DialogProvider } from "./DialogProvider.tsx";
import { KeyboardLayerProvider } from "./KeyboardLayerProvider.tsx";
import { ThemeProvider } from "./ThemeProvider.tsx";
import { ToastProvider } from "./ToastProvider.tsx";

export interface ProvidersProps {
  children: ReactNode;
  preferencesPath?: string;
}

export function Providers({ children, preferencesPath }: ProvidersProps) {
  return (
    <ThemeProvider preferencesPath={preferencesPath}>
      <KeyboardLayerProvider>
        <ToastProvider>
          <DialogProvider>{children}</DialogProvider>
        </ToastProvider>
      </KeyboardLayerProvider>
    </ThemeProvider>
  );
}
