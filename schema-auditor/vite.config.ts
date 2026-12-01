import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

import { localChatsPlugin } from "./server/localChatsPlugin";

export default defineConfig({
  plugins: [react(), localChatsPlugin()],
  optimizeDeps: { include: ["ajv"] },
  server: {
    host: "127.0.0.1",
    port: 5182,
    strictPort: true
  },
  preview: { host: "127.0.0.1", port: 5182, strictPort: true },
  test: {
    environment: "jsdom",
    globals: true,
    include: ["src/**/*.test.{ts,tsx}", "server/**/*.test.ts"]
  }
});
