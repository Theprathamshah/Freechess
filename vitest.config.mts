import { fileURLToPath } from "url";
import { defineConfig } from "vitest/config";

const nodeVersion = Number(process.versions.node.split(".")[0]);

export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  test: {
    include: ["src/**/*.test.ts"],
    // Since Node 25, its own localStorage replaces the one of the test browser
    execArgv: nodeVersion >= 25 ? ["--no-experimental-webstorage"] : [],
  },
});
