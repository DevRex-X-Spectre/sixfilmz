import { defineConfig } from "vitest/config";

export default defineConfig({
  define: { __MEDIA_BASE_URL__: JSON.stringify("") },
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "node",
  },
});
