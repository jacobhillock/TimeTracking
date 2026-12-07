import { defineConfig } from "vite-plus";
import react from "@vitejs/plugin-react";
import { fileURLToPath, URL } from "node:url";

export default defineConfig({
  fmt: {},
  lint: { options: { typeAware: true, typeCheck: true } },
  plugins: [react()],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  ...(process.env.INCLUDE_BASE ? { base: "./" } : {}),
  server: {
    allowedHosts: [".local", "bangek"],
  },
});
