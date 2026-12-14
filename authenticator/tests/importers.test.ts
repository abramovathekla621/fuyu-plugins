import { assert, test } from "fuyu-plugin/testing";
import {
  formatOtpAuthUri,
  parseAnyImportText,
  parseGoogleMigrationUri,
  parseOtpAuthUri,
} from "../src/importers.ts";
import { decodeBase32 } from "../src/otp.ts";

function encodeVarint(value: number): Buffer {
  const out: number[] = [];
  let v = value >>> 0;
  while (v >= 0x80) {
    out.push((v & 0x7f) | 0x80);
    v >>>= 7;
  }
  out.push(v);
  return Buffer.from(out);
}

function pbBytes(field: number, data: Buffer): Buffer {
  return Buffer.concat([encodeVarint((field << 3) | 2), encodeVarint(data.length), data]);
}

function pbVarint(field: number, value: number): Buffer {
  return Buffer.concat([encodeVarint((field << 3) | 0), encodeVarint(value)]);
}

test("parseOtpAuthUri parses TOTP, HOTP, Steam and round-trips via formatOtpAuthUri", () => {
  const totp = parseOtpAuthUri(
    "otpauth://totp/GitHub:alice%40example.com?secret=JBSWY3DPEHPK3PXP&issuer=GitHub&algorithm=SHA256&digits=8&period=60",
  );
  assert.ok(totp);
  assert.equal(totp.issuer, "GitHub");
  assert.equal(totp.account, "alice@example.com");
  assert.equal(totp.secret, "JBSWY3DPEHPK3PXP");
  assert.equal(totp.type, "totp");
  assert.equal(totp.algorithm, "SHA256");
  assert.equal(totp.digits, 8);
  assert.equal(totp.period, 60);

  const uri = formatOtpAuthUri(totp);
  const roundTrip = parseOtpAuthUri(uri);
  assert.ok(roundTrip);
  assert.equal(roundTrip.issuer, totp.issuer);
  assert.equal(roundTrip.account, totp.account);
  assert.equal(roundTrip.secret, totp.secret);
  assert.equal(roundTrip.algorithm, "SHA256");
  assert.equal(roundTrip.digits, 8);
  assert.equal(roundTrip.period, 60);

  const hotp = parseOtpAuthUri(
    "otpauth://hotp/YubiKey:backup?secret=GEZDGNBVGY3TQOJQ&counter=7",
  );
  assert.ok(hotp);
  assert.equal(hotp.type, "hotp");
  assert.equal(hotp.counter, 7);

  const steam = parseOtpAuthUri("otpauth://totp/Steam:gamer?secret=JBSWY3DPEHPK3PXP&issuer=Steam&encoder=steam");
  assert.ok(steam);
  assert.equal(steam.type, "steam");
  assert.equal(steam.digits, 5);

  const steamByDigits = parseOtpAuthUri("otpauth://totp/Steam:gamer?secret=JBSWY3DPEHPK3PXP&issuer=Steam&digits=5");
  assert.ok(steamByDigits);
  assert.equal(steamByDigits.type, "steam");
  assert.equal(steamByDigits.digits, 5);
});

test("parseGoogleMigrationUri decodes Protobuf payload with multiple accounts", () => {
  const rawSecret1 = decodeBase32("JBSWY3DPEHPK3PXP");
  const rawSecret2 = decodeBase32("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");

  const entry1 = Buffer.concat([
    pbBytes(1, rawSecret1),
    pbBytes(2, Buffer.from("GitHub:dev@acme.io", "utf8")),
    pbBytes(3, Buffer.from("GitHub", "utf8")),
    pbVarint(4, 2), // SHA256
    pbVarint(5, 2), // 8 digits
    pbVarint(6, 2), // TOTP
  ]);

  const entry2 = Buffer.concat([
    pbBytes(1, rawSecret2),
    pbBytes(2, Buffer.from("Hardware:slot1", "utf8")),
    pbBytes(3, Buffer.from("Hardware", "utf8")),
    pbVarint(4, 1), // SHA1
    pbVarint(5, 1), // 6 digits
    pbVarint(6, 1), // HOTP
    pbVarint(7, 42), // counter = 42
  ]);

  const payload = Buffer.concat([pbBytes(1, entry1), pbBytes(1, entry2)]);
  const uri = `otpauth-migration://offline?data=${encodeURIComponent(payload.toString("base64"))}`;

  const parsed = parseGoogleMigrationUri(uri);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].issuer, "GitHub");
  assert.equal(parsed[0].account, "dev@acme.io");
  assert.equal(parsed[0].secret, "JBSWY3DPEHPK3PXP");
  assert.equal(parsed[0].algorithm, "SHA256");
  assert.equal(parsed[0].digits, 8);
  assert.equal(parsed[0].type, "totp");

  assert.equal(parsed[1].issuer, "Hardware");
  assert.equal(parsed[1].account, "slot1");
  assert.equal(parsed[1].type, "hotp");
  assert.equal(parsed[1].counter, 42);
});

test("parseAnyImportText supports Aegis, 2FAS, Bitwarden JSON and multi-line URIs", () => {
  // Aegis format
  const aegis = JSON.stringify({
    version: 1,
    db: {
      entries: [
        {
          type: "totp",
          name: "ops@corp.io",
          issuer: "Cloudflare",
          info: { secret: "JBSWY3DPEHPK3PXP", algo: "SHA1", digits: 6, period: 30 },
          groups: ["Cloud"],
        },
      ],
    },
  });
  const aegisRes = parseAnyImportText(aegis);
  assert.equal(aegisRes.accounts.length, 1);
  assert.equal(aegisRes.accounts[0].issuer, "Cloudflare");
  assert.deepEqual(aegisRes.accounts[0].tags, ["Cloud"]);

  // 2FAS format
  const twoFas = JSON.stringify({
    services: [
      {
        name: "Linear",
        secret: "JBSWY3DPEHPK3PXP",
        otp: { account: "team@corp.io", issuer: "Linear", digits: 6, period: 30, algorithm: "SHA1", tokenType: "TOTP" },
      },
    ],
  });
  const twoFasRes = parseAnyImportText(twoFas);
  assert.equal(twoFasRes.accounts.length, 1);
  assert.equal(twoFasRes.accounts[0].issuer, "Linear");

  // Bitwarden format
  const bitwarden = JSON.stringify({
    items: [
      {
        name: "AWS Root",
        login: { username: "root@corp.io", totp: "otpauth://totp/AWS:root@corp.io?secret=JBSWY3DPEHPK3PXP&issuer=AWS" },
      },
      {
        name: "NPM",
        login: { username: "bot", totp: "GEZDGNBVGY3TQOJQ" },
      },
    ],
  });
  const bwRes = parseAnyImportText(bitwarden);
  assert.equal(bwRes.accounts.length, 2);
  assert.equal(bwRes.accounts[0].issuer, "AWS Root");
  assert.equal(bwRes.accounts[1].issuer, "NPM");

  // Multi-line batch with one bad line
  const lines = [
    "otpauth://totp/GitHub:u1?secret=JBSWY3DPEHPK3PXP&issuer=GitHub",
    "not-a-valid-line",
    "otpauth://totp/GitLab:u2?secret=GEZDGNBVGY3TQOJQ&issuer=GitLab",
  ].join("\n");
  const batchRes = parseAnyImportText(lines);
  assert.equal(batchRes.accounts.length, 2);
  assert.equal(batchRes.errors.length, 1);
});
