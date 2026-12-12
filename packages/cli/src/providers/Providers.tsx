import type { AppDatabase } from "@fujincode/db";
import type { ReactNode } from "react";
import { AppProvider } from "./AppProvider.tsx";
import { DialogProvider } from "./DialogProvider.tsx";
import { KeyboardLayerProvider } from "./KeyboardLayerProvider.tsx";
import { ThemeProvider } from "./ThemeProvider.tsx";
import { ToastProvider } from "./ToastProvider.tsx";

export interface ProvidersProps {
  children: ReactNode;
  preferencesPath?: string;
  db?: AppDatabase;
  dbPath?: string;
  workspaceRoot?: string;
  initialProviderId?: string;
  initialModelId?: string;
  providersConfigPath?: string;
  modelsCachePath?: string;
  env?: Record<string, string | undefined>;
}

export function Providers({
  children,
  preferencesPath,
  db,
  dbPath,
  workspaceRoot,
  initialProviderId,
  initialModelId,
  providersConfigPath,
  modelsCachePath,
  env,
}: ProvidersProps) {
  return (
    <AppProvider
      db={db}
      dbPath={dbPath}
      workspaceRoot={workspaceRoot}
      initialProviderId={initialProviderId}
      initialModelId={initialModelId}
      providersConfigPath={providersConfigPath}
      modelsCachePath={modelsCachePath}
      env={env}
    >
      <ThemeProvider preferencesPath={preferencesPath}>
        <KeyboardLayerProvider>
          <ToastProvider>
            <DialogProvider>{children}</DialogProvider>
          </ToastProvider>
        </KeyboardLayerProvider>
      </ThemeProvider>
    </AppProvider>
  );
}
