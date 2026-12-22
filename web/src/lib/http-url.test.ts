import { describe, expect, it } from "vitest";

import { httpUrl } from "./http-url";

describe("httpUrl", () => {
  it("keeps http and https links", () => {
    expect(httpUrl("https://github.com/qdit/x")).toBe("https://github.com/qdit/x");
    expect(httpUrl("http://example.com/")).toBe("http://example.com/");
  });

  it("drops every other scheme, and text that is not a URL", () => {
    for (const value of [
      "javascript:alert(1)",
      " JavaScript:alert(1)",
      "java\nscript:alert(1)",
      "data:text/html,<script>",
      "ftp://example.com",
      "example.com",
      "",
      null,
    ]) {
      expect(httpUrl(value)).toBeNull();
    }
  });
});
