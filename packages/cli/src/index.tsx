import { createCliRenderer } from "@opentui/core";
import { createRoot } from "@opentui/react";
import { RouterProvider } from "react-router";
import { createAppRouter } from "./router.tsx";

// Prevent AI SDK and Node/Bun warnings from writing raw stderr text over the OpenTUI screen
(globalThis as { AI_SDK_LOG_WARNINGS?: boolean }).AI_SDK_LOG_WARNINGS = false;
process.on("warning", () => {});

const router = createAppRouter();
const renderer = await createCliRenderer({ exitOnCtrlC: false });

createRoot(renderer).render(<RouterProvider router={router} />);
