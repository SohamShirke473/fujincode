import { defineConfig } from "drizzle-kit";
import { getDefaultDbPath } from "./src/index.ts";

export default defineConfig({
  dialect: "sqlite",
  schema: "./src/schema.ts",
  out: "./drizzle",
  dbCredentials: {
    url: process.env.DB_FILE_NAME ?? getDefaultDbPath(),
  },
});
