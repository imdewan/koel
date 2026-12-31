import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const api = process.env.MAGPIE_API ?? "http://127.0.0.1:4180";

export default defineConfig({
  plugins: [react()],
  build: { target: "es2023", assetsInlineLimit: 0, chunkSizeWarningLimit: 900 },
  server: {
    port: 5180,
    strictPort: true,
    proxy: Object.fromEntries(["/api", "/mcp", "/oauth", "/openapi.json", "/.well-known"].map((p) => [p, { target: api, changeOrigin: false }])),
  },
});
