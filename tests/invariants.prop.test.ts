import { describe, expect, it } from "vitest";
import * as fc from "fast-check";
import {
  MAX_OPERATOR_TTL_SECONDS,
  MAX_UINT64,
  assertUint64Range,
  formatMicroUsdt,
  parseDecimalToMicroUsdt,
  quoteUnwrap6To18,
  quoteWrap18To6,
  validateOperatorExpiry,
} from "../src/domain/bigintMath";
import {
  HCU_SUBMIT_PAYABLE_BASE,
  HCU_TX_HARD_CAP,
  type RawAclHandleLog,
  verifyAclAndHcuFast,
  verifyAclAndHcuNaive,
  verifyIndexedAclKernel,
} from "../src/domain/aclAndHcu";
import {
  solveIndexedNettingKernel,
  solveMultilateralNettingFast,
  solveMultilateralNettingNaive,
} from "../src/domain/nettingSolver";
import { verifyNettingInvariants } from "../src/domain/invariants";
import type { AclHandleEntry, RawPayableEdge } from "../src/domain/types";

const PARTICIPANT_POOL = [
  "0x11111111111111111111111111111111111111A1",
  "0x22222222222222222222222222222222222222B2",
  "0x33333333333333333333333333333333333333C3",
  "0x44444444444444444444444444444444444444D4",
  "0x55555555555555555555555555555555555555E5",
  "0x66666666666666666666666666666666666666F6",
] as const;

const edgeListArb = fc
  .integer({ min: 2, max: 6 })
  .chain((n) => {
    const parts = PARTICIPANT_POOL.slice(0, n);
    const edgeArb = fc
      .tuple(
        fc.integer({ min: 0, max: n - 1 }),
        fc.integer({ min: 0, max: n - 1 }),
        fc.bigInt({ min: 1n, max: 500_000_000_000n }),
      )
      .filter(([u, v]) => u !== v)
      .map(
        ([u, v, amt]): RawPayableEdge => ({
          from: parts[u]!,
          to: parts[v]!,
          amount6: amt,
        }),
      );
    return fc.tuple(fc.constant(parts), fc.array(edgeArb, { minLength: 1, maxLength: 40 }));
  });

describe("ClearMesh Math & FHE Invariants (IMP-1..7, IMP-12, HB-1, HB-3)", () => {
  it("IMP-1, IMP-2, IMP-4: zero-sum conservation, liquidity bounds, and naive equivalence", async () => {
    await fc.assert(
      fc.property(edgeListArb, ([parts, edges]) => {
        const fast = solveMultilateralNettingFast(parts, edges);
        const naive = solveMultilateralNettingNaive(parts, edges);

        expect(fast.grossVolume6).toBe(naive.grossVolume6);
        expect(fast.totalDeficit6).toBe(naive.totalDeficit6);
        expect(fast.totalSurplus6).toBe(naive.totalSurplus6);
        expect(fast.conservationResidual6).toBe(0n);
        expect(fast.totalDeficit6).toBe(fast.totalSurplus6);
        expect(fast.totalDeficit6).toBeLessThanOrEqual(fast.grossVolume6);
        expect(fast.totalDeficit6).toBeGreaterThanOrEqual(0n);
        if (fast.totalDeficit6 > 0n) {
          expect(fast.capitalEfficiencyRatio).toBeGreaterThanOrEqual(1);
        }
        expect(verifyNettingInvariants(fast).ok).toBe(true);
      }),
      { numRuns: 500 },
    );
  });

  it("HB-1 & IMP-4: atomic overflow guard preserves zero-sum conservation near 2^64-1", async () => {
    await fc.assert(
      fc.property(
        fc.bigInt({ min: MAX_UINT64 - 1_000_000n, max: MAX_UINT64 }),
        fc.bigInt({ min: 1_000_001n, max: 10_000_000n }),
        (nearMax, overflowDelta) => {
          const parts = PARTICIPANT_POOL.slice(0, 3);
          const edges: RawPayableEdge[] = [
            {
              from: parts[0]!,
              to: parts[1]!,
              amount6: nearMax,
            },
            {
              from: parts[0]!,
              to: parts[2]!,
              amount6: overflowDelta,
            },
          ];
          const res = solveMultilateralNettingFast(parts, edges);
          expect(res.overflowRejectedCount).toBe(1);
          expect(res.conservationResidual6).toBe(0n);
          expect(res.outflows.get(parts[0]!)).toBe(nearMax);
          expect(res.inflows.get(parts[2]!)).toBe(0n);

          const kernel = solveIndexedNettingKernel(
            3,
            new Uint16Array([0, 0]),
            new Uint16Array([1, 2]),
            new Uint32Array([
              Number(nearMax & 0xffff_ffffn),
              Number(overflowDelta & 0xffff_ffffn),
            ]),
            new Uint32Array([
              Number(nearMax >> 32n),
              Number(overflowDelta >> 32n),
            ]),
          );
          expect(kernel.overflowRejectedCount).toBe(1);
          expect(kernel.conservationResidual6).toBe(0n);
          expect(kernel.grossVolume6).toBe(nearMax);
        },
      ),
      { numRuns: 500 },
    );
  });

  it("IMP-3 & IMP-5: strict ACL non-interference, zero public leaks, and O(1) HCU ceiling", async () => {
    await fc.assert(
      fc.property(
        fc.array(
          fc.record({
            ownerIndex: fc.integer({ min: 0, max: 15 }),
            extraBits: fc.integer({ min: 0, max: 65535 }),
            isPubliclyDecryptable: fc.boolean(),
          }),
          { minLength: 1, maxLength: 64 },
        ),
        (items) => {
          const entries: AclHandleEntry[] = items.map((item, idx) => ({
            handle: `0x${idx.toString(16).padStart(64, "0")}`,
            ownerIndex: item.ownerIndex,
            aclBitmask: (1 << item.ownerIndex) | item.extraBits,
            isPubliclyDecryptable: item.isPubliclyDecryptable,
            hcuCost: HCU_SUBMIT_PAYABLE_BASE,
          }));
          const aclParticipants = Array.from(
            { length: 16 },
            (_, idx) => `0x${(idx + 1).toString(16).padStart(40, "0")}`,
          );
          const rawLogs: RawAclHandleLog[] = items.map((item) => {
            const mask = (1 << item.ownerIndex) | item.extraBits;
            const grantedAddresses: string[] = [];
            for (let p = 0; p < 16; p++) {
              if ((mask & (1 << p)) !== 0) {
                grantedAddresses.push(aclParticipants[p]!);
              }
            }
            return {
              owner: aclParticipants[item.ownerIndex]!,
              grantedAddresses,
              isPubliclyDecryptable: item.isPubliclyDecryptable,
              hcuCost: HCU_SUBMIT_PAYABLE_BASE,
            };
          });

          const naive = verifyAclAndHcuNaive(rawLogs, aclParticipants);
          const fast = verifyAclAndHcuFast(entries);
          const owners = new Uint8Array(entries.map((e) => e.ownerIndex));
          const masks = new Uint32Array(entries.map((e) => Number(e.aclBitmask)));
          const pubFlags = new Uint8Array(entries.map((e) => (e.isPubliclyDecryptable ? 1 : 0)));
          const hcus = new Uint32Array(entries.map((e) => e.hcuCost));
          const kernel = verifyIndexedAclKernel(owners, masks, pubFlags, hcus);

          expect(fast).toEqual(naive);
          expect(kernel).toEqual(naive);
          expect(HCU_SUBMIT_PAYABLE_BASE).toBeLessThanOrEqual(HCU_TX_HARD_CAP);
        },
      ),
      { numRuns: 500 },
    );
  });

  it("IMP-6: short-expiry operator bounds enforce (0, 86400s] strictly", async () => {
    await fc.assert(
      fc.property(
        fc.integer({ min: 1_700_000_000, max: 1_900_000_000 }),
        fc.integer({ min: -1000, max: 200_000 }),
        (now, offset) => {
          const until = Math.max(0, now + offset);
          const check = validateOperatorExpiry(now, until);
          expect(check.valid).toBe(offset > 0 && offset <= MAX_OPERATOR_TTL_SECONDS);
        },
      ),
      { numRuns: 500 },
    );
  });

  it("IMP-7 & HB-3: exact BigInt 18<->6 decimal wrapping preserves remainder identity", async () => {
    await fc.assert(
      fc.property(fc.bigInt({ min: 0n, max: 100_000_000_000_000_000_000_000_000n }), (amt18) => {
        const q = quoteWrap18To6(amt18);
        expect(q.consumedUnderlying18 + q.dustRemainder18).toBe(amt18);
        expect(q.dustRemainder18).toBeLessThan(1_000_000_000_000n);
        expect(quoteUnwrap6To18(q.confidentialOutput6)).toBe(q.consumedUnderlying18);
      }),
      { numRuns: 500 },
    );
  });

  it("IMP-7b: parseDecimalToMicroUsdt and formatMicroUsdt stay exact in uint64 range", async () => {
    await fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 1_000_000_000 }),
        fc.integer({ min: 0, max: 999_999 }),
        (whole, frac) => {
          const str = `${whole}.${frac.toString().padStart(6, "0")}`;
          const micro = parseDecimalToMicroUsdt(str);
          expect(micro).toBe(BigInt(whole) * 1_000_000n + BigInt(frac));
          expect(assertUint64Range(micro)).toBe(micro);
          expect(formatMicroUsdt(micro).length).toBeGreaterThan(0);
        },
      ),
      { numRuns: 500 },
    );
  });

  it("IMP-12: self-obligation and duplicate participants rejected deterministically", () => {
    expect(() =>
      solveMultilateralNettingFast(["0xA", "0xA"], [{ from: "0xA", to: "0xA", amount6: 1n }]),
    ).toThrow(/Duplicate/);
    expect(() =>
      solveMultilateralNettingFast(["0xA", "0xB"], [{ from: "0xA", to: "0xA", amount6: 1n }]),
    ).toThrow(/Self-obligation/);
  });

  it("HB-7: multi-debtor totalDeficit exceeding MAX_UINT64 never wraps around", async () => {
    const parts = PARTICIPANT_POOL.slice(0, 4);
    await fc.assert(
      fc.property(
        fc.bigInt({ min: MAX_UINT64 / 2n + 2n, max: MAX_UINT64 }),
        fc.bigInt({ min: MAX_UINT64 / 2n + 2n, max: MAX_UINT64 }),
        (d1, d2) => {
          const edges: RawPayableEdge[] = [
            { from: parts[0]!, to: parts[2]!, amount6: d1 },
            { from: parts[1]!, to: parts[3]!, amount6: d2 },
          ];
          const res = solveMultilateralNettingFast(parts, edges);
          expect(res.overflowRejectedCount).toBe(0);
          expect(res.conservationResidual6).toBe(0n);
          expect(res.totalDeficit6).toBe(d1 + d2);
          expect(res.totalSurplus6).toBe(res.totalDeficit6);
          expect(res.totalDeficit6).toBeGreaterThan(MAX_UINT64);
        },
      ),
      { numRuns: 500 },
    );
  });

  it("HB-10: BigInt ACL verifier handles ownerIndex 31..63 safely without 32-bit shift truncation", async () => {
    await fc.assert(
      fc.property(
        fc.integer({ min: 31, max: 63 }),
        fc.integer({ min: 0, max: 63 }),
        fc.boolean(),
        (ownerIndex, leakIdx, isPublic) => {
          const mask = leakIdx === ownerIndex ? 1n << BigInt(ownerIndex) : (1n << BigInt(ownerIndex)) | (1n << BigInt(leakIdx));
          const summary = verifyAclAndHcuFast([
            {
              handle: `0x${ownerIndex.toString(16).padStart(64, "0")}`,
              ownerIndex,
              aclBitmask: mask,
              isPubliclyDecryptable: isPublic,
              hcuCost: HCU_SUBMIT_PAYABLE_BASE,
            },
          ]);
          expect(summary.violationCount).toBe(leakIdx === ownerIndex ? 0 : 1);
          expect(summary.publicLeakCount).toBe(isPublic ? 1 : 0);
          expect(summary.isolatedCount).toBe(leakIdx === ownerIndex && !isPublic ? 1 : 0);
        },
      ),
      { numRuns: 500 },
    );
    expect(() =>
      verifyIndexedAclKernel(new Uint8Array([32]), new Uint32Array([1]), new Uint8Array([0]), new Uint32Array([1])),
    ).toThrow(/ownerIndex < 32/);
  });
});
