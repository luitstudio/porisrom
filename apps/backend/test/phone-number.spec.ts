import { describe, expect, it } from "vitest";
import { normalizePhoneNumber } from "../src/profiles/phone-number";

describe("normalizePhoneNumber", () => {
  it("normalizes national and formatted international numbers", () => {
    expect(normalizePhoneNumber("98765 43210")).toBe("+919876543210");
    expect(normalizePhoneNumber("+91 (98765) 43210")).toBe("+919876543210");
  });

  it.each(["", "123", "+0123456789", "98765abc43210", "++919876543210", "+1234567890123456"])("rejects invalid input %s", (value) => {
    expect(() => normalizePhoneNumber(value)).toThrow();
  });
});
