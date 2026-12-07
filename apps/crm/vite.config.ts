import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5174,
    // In development, send API calls to `wrangler dev` (apps/api).
    proxy: { "/api": { target: "http://localhost:8787" } },
  },
});
