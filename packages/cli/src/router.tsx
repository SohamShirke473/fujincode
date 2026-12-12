import { createMemoryRouter } from "react-router";
import type { MessageResponder } from "./chat/types.ts";
import { RootLayout } from "./layouts/RootLayout.tsx";
import { HomeScreen } from "./screens/HomeScreen.tsx";
import { NewSessionScreen } from "./screens/NewSessionScreen.tsx";
import { SessionScreen } from "./screens/SessionScreen.tsx";

export interface AppRouterOptions {
  initialEntries?: string[];
  preferencesPath?: string;
  createSessionId?: () => string;
  respond?: MessageResponder;
}

export function createAppRouter(options: AppRouterOptions = {}) {
  const {
    initialEntries = ["/"],
    preferencesPath,
    createSessionId,
    respond,
  } = options;

  return createMemoryRouter(
    [
      {
        path: "/",
        element: <RootLayout preferencesPath={preferencesPath} />,
        children: [
          {
            index: true,
            element: <HomeScreen />,
          },
          {
            path: "sessions/new",
            element: <NewSessionScreen createSessionId={createSessionId} />,
          },
          {
            path: "sessions/:id",
            element: <SessionScreen respond={respond} />,
          },
        ],
      },
    ],
    { initialEntries },
  );
}
