import { assert, test } from "fuyu-plugin/testing";
import {
  computeOtp,
  decodeBase32,
  encodeBase32,
  generateHotp,
  generateSteamCodeAtStep,
  isValidBase32,
  normalizeBase32,
} from "../src/otp.ts";

test("Base32 normalize, validate, encode and decode round-trip", () => {
  assert.equal(normalizeBase32(" jbsw-y3dp ehpk 3pxp=== "), "JBSWY3DPEHPK3PXP");
  assert.equal(isValidBase32("JBSWY3DPEHPK3PXP"), true);
  assert.equal(isValidBase32("12345678"), false);
  assert.equal(isValidBase32("SHORT"), false);

  const raw = Buffer.from("12345678901234567890", "ascii");
  const b32 = encodeBase32(raw);
  assert.equal(b32, "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
  assert.deepEqual(decodeBase32(b32), raw);
});

test("RFC 4226 Appendix D HOTP test vectors (SHA1, 6 digits)", () => {
  const secret = Buffer.from("12345678901234567890", "ascii");
  const expected = [
    "755224",
    "287082",
    "359152",
    "969429",
    "338314",
    "254676",
    "287922",
    "162583",
    "399871",
    "520489",
  ];
  for (let counter = 0; counter < expected.length; counter += 1) {
    assert.equal(generateHotp(secret, counter, { algorithm: "SHA1", digits: 6 }), expected[counter]);
  }
});

test("RFC 6238 Appendix B TOTP test vectors (SHA1, SHA256, SHA512, 8 digits)", () => {
  const secSha1 = encodeBase32(Buffer.from("12345678901234567890", "ascii"));
  const secSha256 = encodeBase32(Buffer.from("12345678901234567890123456789012", "ascii"));
  const secSha512 = encodeBase32(
    Buffer.from("1234567890123456789012345678901234567890123456789012345678901234", "ascii"),
  );

  const vectors: Array<[number, string, string, string]> = [
    [59, "94287082", "46119246", "90693936"],
    [1111111109, "07081804", "68084774", "25091201"],
    [1111111111, "14050471", "67062674", "99943326"],
    [1234567890, "89005924", "91819424", "93441116"],
    [2000000000, "69279037", "90698825", "38618901"],
    [20000000000, "65353130", "77737706", "47863826"],
  ];

  for (const [tsSec, exp1, exp256, exp512] of vectors) {
    const ms = tsSec * 1000;
    assert.equal(
      computeOtp(secSha1, { type: "totp", algorithm: "SHA1", digits: 8, period: 30, counter: 0 }, ms).code,
      exp1,
    );
    assert.equal(
      computeOtp(secSha256, { type: "totp", algorithm: "SHA256", digits: 8, period: 30, counter: 0 }, ms).code,
      exp256,
    );
    assert.equal(
      computeOtp(secSha512, { type: "totp", algorithm: "SHA512", digits: 8, period: 30, counter: 0 }, ms).code,
      exp512,
    );
  }
});

test("computeOtp computes nextCode, remainingSec, progress, HOTP, and Steam Guard", () => {
  const sec = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
  // At t=26s of 30s period -> remainingSec=4, nextCode equals t=30s code
  const r26 = computeOtp(sec, { type: "totp", algorithm: "SHA1", digits: 6, period: 30, counter: 0 }, 26_000);
  const r30 = computeOtp(sec, { type: "totp", algorithm: "SHA1", digits: 6, period: 30, counter: 0 }, 30_000);
  assert.equal(r26.remainingSec, 4);
  assert.equal(r26.nextCode, r30.code);
  assert.ok(r26.progress > 0 && r26.progress < 0.2);

  // Steam Guard 5 chars from Steam alphabet
  const steamRes = computeOtp(sec, { type: "steam", algorithm: "SHA1", digits: 5, period: 30, counter: 0 }, 59_000);
  assert.equal(steamRes.code.length, 5);
  assert.match(steamRes.code, /^[23456789BCDFGHJKMNPQRTVWXY]{5}$/);
  assert.equal(steamRes.code, generateSteamCodeAtStep(decodeBase32(sec), Math.floor(59 / 30)));
  assert.equal(steamRes.nextCode?.length, 5);

  // HOTP ignores clock and returns counter-based code
  const hotp0 = computeOtp(sec, { type: "hotp", algorithm: "SHA1", digits: 6, period: 0, counter: 0 }, 123_456);
  assert.equal(hotp0.code, "755224");
  assert.equal(hotp0.nextCode, null);
  assert.equal(hotp0.remainingSec, 0);
});
