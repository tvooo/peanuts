import base from "./vitest.config.ts";

// Needs the server binary: `npm run test:devices` from the root builds it
export default {
  ...base,
  test: { ...base.test, include: ["test/**/*.test.ts"], testTimeout: 30000 },
};
