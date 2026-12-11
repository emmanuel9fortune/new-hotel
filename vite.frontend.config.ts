import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Frontend-only preview that does not start the Cloudflare worker or Hyperdrive.
export default defineConfig({
  plugins: [react()],
});
