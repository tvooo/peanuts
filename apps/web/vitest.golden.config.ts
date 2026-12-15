import base from "./vitest.config.ts";

// Writes the iOS core's golden figures: `npm run ios:golden` from the root
export default {
  ...base,
  test: { ...base.test, include: ["test/ios-golden.ts"] },
};
