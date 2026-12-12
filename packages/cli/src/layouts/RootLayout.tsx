import { Outlet } from "react-router";
import { Providers } from "../providers/index.ts";

export interface RootLayoutProps {
  preferencesPath?: string;
}

export function RootLayout({ preferencesPath }: RootLayoutProps) {
  return (
    <Providers preferencesPath={preferencesPath}>
      <Outlet />
    </Providers>
  );
}
