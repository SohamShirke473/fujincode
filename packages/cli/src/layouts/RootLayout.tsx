import type { AppDatabase } from "@fujincode/db";
import { Outlet } from "react-router";
import { Providers } from "../providers/index.ts";

export interface RootLayoutProps {
  preferencesPath?: string;
  db?: AppDatabase;
  dbPath?: string;
  workspaceRoot?: string;
  providersConfigPath?: string;
  modelsCachePath?: string;
  env?: Record<string, string | undefined>;
}

export function RootLayout({
  preferencesPath,
  db,
  dbPath,
  workspaceRoot,
  providersConfigPath,
  modelsCachePath,
  env,
}: RootLayoutProps) {
  return (
    <Providers
      preferencesPath={preferencesPath}
      db={db}
      dbPath={dbPath}
      workspaceRoot={workspaceRoot}
      providersConfigPath={providersConfigPath}
      modelsCachePath={modelsCachePath}
      env={env}
    >
      <Outlet />
    </Providers>
  );
}
