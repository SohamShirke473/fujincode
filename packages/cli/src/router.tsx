import type { AppDatabase } from "@fujincode/db";
import { TextAttributes } from "@opentui/core";
import { createMemoryRouter, useRouteError } from "react-router";
import type { LanguageModel, StreamResponder } from "./chat/types.ts";
import { RootLayout } from "./layouts/RootLayout.tsx";
import { HomeScreen } from "./screens/HomeScreen.tsx";
import { NewSessionScreen } from "./screens/NewSessionScreen.tsx";
import { SessionScreen } from "./screens/SessionScreen.tsx";

function RouterErrorFallback() {
  const error = useRouteError();
  const message =
    error instanceof Error
      ? (error.stack ?? error.message)
      : typeof error === "string"
        ? error
        : JSON.stringify(error);

  return (
    <box flexDirection="column" padding={1} gap={1}>
      <text fg="#ff5555" attributes={TextAttributes.BOLD}>
        Application Error
      </text>
      <text fg="#ff8888">{message}</text>
    </box>
  );
}

export interface AppRouterOptions {
  initialEntries?: string[];
  preferencesPath?: string;
  db?: AppDatabase;
  dbPath?: string;
  workspaceRoot?: string;
  initialProviderId?: string;
  initialModelId?: string;
  providersConfigPath?: string;
  modelsCachePath?: string;
  env?: Record<string, string | undefined>;
  createSessionId?: () => string;
  respond?: StreamResponder;
  modelOverride?: LanguageModel;
}

export function createAppRouter(options: AppRouterOptions = {}) {
  const {
    initialEntries = ["/"],
    preferencesPath,
    db,
    dbPath,
    workspaceRoot,
    initialProviderId,
    initialModelId,
    providersConfigPath,
    modelsCachePath,
    env,
    createSessionId,
    respond,
    modelOverride,
  } = options;

  return createMemoryRouter(
    [
      {
        path: "/",
        errorElement: <RouterErrorFallback />,
        element: (
          <RootLayout
            preferencesPath={preferencesPath}
            db={db}
            dbPath={dbPath}
            workspaceRoot={workspaceRoot}
            initialProviderId={initialProviderId}
            initialModelId={initialModelId}
            providersConfigPath={providersConfigPath}
            modelsCachePath={modelsCachePath}
            env={env}
          />
        ),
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
            element: (
              <SessionScreen respond={respond} modelOverride={modelOverride} />
            ),
          },
        ],
      },
    ],
    { initialEntries },
  );
}
