import { createCliRenderer } from "@opentui/core";
import { createRoot } from "@opentui/react";
import { RouterProvider } from "react-router";
import { createAppRouter } from "./router.tsx";

const router = createAppRouter();
const renderer = await createCliRenderer({ exitOnCtrlC: false });

createRoot(renderer).render(<RouterProvider router={router} />);
