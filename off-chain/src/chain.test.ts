import { describe, expect, it } from "vitest";

import { koiosProvider } from "./chain.js";

// Koios answers 403 to an empty or made-up token, and Mesh hides it.
describe("koiosProvider", () => {
  const headers = (token: string) =>
    JSON.stringify(
      (koiosProvider("preprod", token) as unknown as { _axiosInstance: { defaults: { headers: unknown } } })
        ._axiosInstance.defaults.headers,
    );

  it("sends no token when there is none", () => {
    expect(headers("")).not.toContain("Bearer");
  });

  it("sends the token it is given", () => {
    expect(headers("abc")).toContain("Bearer abc");
  });

  it("refuses a network Koios does not serve", () => {
    expect(() => koiosProvider("devnet" as never, "")).toThrow("does not serve");
  });
});
