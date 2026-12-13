import { describe, expect, it } from "vitest";
import {
  createCommitment,
  generateSaltHex,
  normalizeSecret,
  sha256Hex,
  verifyCommitment,
} from "@/lib/net/commitReveal";

describe("commitReveal cryptographic helpers", () => {
  it("computes standard SHA-256 hex digests", async () => {
    expect(await sha256Hex("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
    expect(await sha256Hex("")).toBe(
      "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    );
  });

  it("normalizes secrets cleanly and generates hex salts", () => {
    expect(normalizeSecret("  cipher-word  ")).toBe("CIPHER-WORD");
    const salt = generateSaltHex(16);
    expect(salt).toMatch(/^[0-9a-f]{32}$/);
  });

  it("creates verifiable commitments and rejects wrong reveals", async () => {
    const c1 = await createCommitment("  Obsidian ");
    const c2 = await createCommitment("Obsidian");
    expect(c1.salt).not.toBe(c2.salt);
    expect(c1.hash).not.toBe(c2.hash);

    expect(await verifyCommitment("obsidian", c1.salt, c1.hash)).toBe(true);
    expect(await verifyCommitment(" OBSIDIAN ", c1.salt, c1.hash)).toBe(true);
    expect(await verifyCommitment("wrong", c1.salt, c1.hash)).toBe(false);
    expect(await verifyCommitment("obsidian", c2.salt, c1.hash)).toBe(false);
    expect(await verifyCommitment("", c1.salt, c1.hash)).toBe(false);
  });
});
