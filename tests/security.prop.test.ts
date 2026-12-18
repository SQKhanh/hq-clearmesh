import { describe, expect, it } from "vitest";
import * as fc from "fast-check";
import {
  buildCertificateCsv,
  buildCertificateJson,
  buildCertificateMarkdown,
  escapeMarkdownCell,
  parseCertificateJsonSafe,
  sanitizeCsvCell,
} from "../src/domain/exportAudit";
import { isBufferZeroed, zeroizeUint8Array } from "../src/adapters/storageAdapter";
import { evaluateChainSnapshot } from "../src/adapters/bscTestnetRpc";
import type { AuditCertificate } from "../src/domain/types";

describe("ClearMesh Security & Export Property Tests (IMP-8..11, HB-2, HB-6, HB-9, HB-10)", () => {
  it("IMP-8 & HB-2 & HB-10: CSV formula injection (incl. Unicode spaces/BOM/formfeed) neutralized", async () => {
    await fc.assert(
      fc.property(
        fc.constantFrom(
          "",
          " ",
          "  ",
          "\u000b",
          "\u000c",
          "\u00a0",
          "\ufeff",
          "\u2000",
          "\u2003",
          "\u200b",
          "\u2028",
          "\u2029",
          "\u202f",
          "\u205f",
          "\u3000",
        ),
        fc.constantFrom("=", "+", "-", "@", "\t", "\r", "\u000b", "\u000c"),
        fc.string({ minLength: 1, maxLength: 40 }),
        (prefix, trigger, body) => {
          const payload = `${prefix}${trigger}${body}`;
          const cell = sanitizeCsvCell(payload);
          expect(cell.startsWith("\"'")).toBe(true);
          expect(cell.endsWith("\"")).toBe(true);
        },
      ),
      { numRuns: 500 },
    );
  });

  it("IMP-9 & HB-6: Markdown escapes HTML/delimiters & JSON guards prototype pollution", async () => {
    await fc.assert(
      fc.property(fc.string({ minLength: 1, maxLength: 60 }), (unsafeText) => {
        const injected = `<script>${unsafeText}|[]\`</script>`;
        const escaped = escapeMarkdownCell(injected);
        expect(escaped).not.toContain("<");
        expect(escaped).not.toContain(">");
      }),
      { numRuns: 500 },
    );

    const maliciousJson =
      "{\"protocol\":\"ClearMesh\",\"entities\":[],\"__proto__\":{\"polluted\":true}}";
    expect(() => parseCertificateJsonSafe(maliciousJson)).toThrow(/Forbidden key/);
  });

  it("IMP-11: RAM buffer zeroization overwrites 100% of bytes to 0", async () => {
    await fc.assert(
      fc.property(fc.uint8Array({ minLength: 1, maxLength: 128 }), (buf) => {
        const copy = new Uint8Array(buf);
        zeroizeUint8Array(copy);
        expect(isBufferZeroed(copy)).toBe(true);
      }),
      { numRuns: 500 },
    );
  });

  it("certificate builders produce valid CSV/Markdown/JSON with injection guards", () => {
    const cert: AuditCertificate = {
      protocol: "ClearMesh",
      network: "BSC Testnet (Chain ID 97)",
      cycleId: 7,
      cycleStatus: "SETTLED",
      clearinghouseAddress: "Local Hardhat FHEVM Contract",
      confidentialTokenAddress: "0xbD875FBC6048461f703691793049Da082CeF9e78",
      registryAddress: "0x84c5B9669b1BA109D31096c64AFEF1473Ac4Db43",
      participantCount: 2,
      encryptedEdgeCount: 2,
      grossVolumeUsdt: "100.00",
      netLiquidityUsdt: "10.00",
      conservationResidualUsdt: "0.00",
      capitalEfficiencyMultiplier: "10.00",
      totalPerTxHcu: 135128,
      aclViolations: 0,
      publicLeakCount: 0,
      generatedAtIso: "2026-12-18T00:00:00.000Z",
      entities: [
        {
          label: "=HYPERLINK(\"http://evil\",\"Desk A\")",
          address: "0x11111111111111111111111111111111111111A1",
          netHandle: "0x1111111111111111111111111111111111111111111111111111111111111111",
          role: "DEBTOR",
          netAmountUsdt: "10.00",
          settled: true,
        },
      ],
    };

    const csv = buildCertificateCsv(cert);
    expect(csv).toContain("\"'=HYPERLINK");
    const md = buildCertificateMarkdown(cert);
    expect(md).toContain("# ClearMesh Clearing Certificate");
    const json = buildCertificateJson(cert);
    expect(parseCertificateJsonSafe(json).cycleId).toBe(7);
  });

  it("HB-9: evaluateChainSnapshot rejects every non-97 Chain ID with status error", async () => {
    await fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 100_000 }).filter((id) => id !== 97),
        fc.boolean(),
        fc.boolean(),
        (wrongChainId, cUsdcDeployed, regDeployed) => {
          const snap = evaluateChainSnapshot({
            chainId: wrongChainId,
            blockNumber: 123456,
            rpcUrl: "https://evil-rpc.example",
            cUsdcDeployed,
            regDeployed,
            tokenName: "Fake",
            tokenSymbol: "FAKE",
            tokenDecimals: 6,
            pairCount: 1,
          });
          expect(snap.status).toBe("error");
          expect(snap.cUsdcMock.deployed).toBe(false);
          expect(snap.registry.deployed).toBe(false);
          expect(snap.errorMessage).toContain("Chain ID mismatch");
        },
      ),
      { numRuns: 500 },
    );
  });

  it("HB-25: sanitizeCsvCell neutralizes C0/C1 controls & Unicode Bidi/Format prefixes (>=500 runs)", async () => {
    const controlOrBidiArb = fc.oneof(
      fc.integer({ min: 0x00, max: 0x1f }).map((c) => String.fromCharCode(c)),
      fc.integer({ min: 0x7f, max: 0xa0 }).map((c) => String.fromCharCode(c)),
      fc.constantFrom(
        "\u00ad",
        "\u200c",
        "\u200d",
        "\u200e",
        "\u200f",
        "\u202a",
        "\u202b",
        "\u202c",
        "\u202d",
        "\u202e",
        "\u2060",
        "\ufeff",
      ),
    );
    await fc.assert(
      fc.property(
        controlOrBidiArb,
        fc.constantFrom("=", "+", "-", "@", "\t", "\r", "\v", "\f"),
        fc.string({ minLength: 1, maxLength: 32 }),
        (pad, trigger, body) => {
          const safe = sanitizeCsvCell(`${pad}${trigger}${body}`);
          expect(safe.startsWith("\"'")).toBe(true);
          expect(safe.endsWith("\"")).toBe(true);
          for (const ch of ["\u0000", "\u0008", "\u001f", "\u200c", "\u202e", "\u2060"]) {
            expect(safe).not.toContain(ch);
          }
        },
      ),
      { numRuns: 500 },
    );
  });
});
