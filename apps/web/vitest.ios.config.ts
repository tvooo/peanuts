import base from "./vitest.config.ts";

// Needs the server binary and Swift: `npm run test:ios` from the root
export default {
  ...base,
  test: { ...base.test, include: ["test/**/*.e2e.ts"] },
};
