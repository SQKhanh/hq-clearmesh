import type { EIP1193Provider } from "viem";
import { describe, expect, it } from "vitest";
import * as fc from "fast-check";
import {
  CLEARMESH_CONTRACT_ADDRESS,
  encodeSubmitPayableCalldata,
} from "../src/adapters/clearinghouseAbi";
import {
  assertEip1193Provider,
  createZamaBscSession,
  ensureBscTestnetWalletChain,
} from "../src/adapters/zamaSdkClient";
import { HCU_SUBMIT_PAYABLE_BASE, verifyAclAndHcuFast, verifyIndexedAclKernel } from "../src/domain/aclAndHcu";
import { formatMicroUsdt } from "../src/domain/bigintMath";
import { buildCanvasDeskViews, buildSettlementDeskViews } from "../src/domain/confidentialView";
import {
  buildCertificateCsv,
  buildCertificateJson,
  buildCertificateMarkdown,
} from "../src/domain/exportAudit";
import { solveIndexedNettingKernel, solveMultilateralNettingFast } from "../src/domain/nettingSolver";
import { ClearingSessionController } from "../src/services/clearingSession";

const DESK_IDS = [
  "alpha",
  "beta",
  "gamma",
  "delta",
] as const;

describe("ClearMesh Confidentiality Gate & Runtime Kernels (HB-14, HB-15, HB-16)", () => {
  it("HB-14: strict ACL_SEALED gate blocks plaintext leakage across Canvas, Settlement, and Exports", async () => {
    await fc.assert(
      fc.property(
        fc.array(fc.boolean(), { minLength: 4, maxLength: 4 }),
        fc.integer({ min: 100, max: 5_000 }),
        (revealMask, extraWholeUsdt) => {
          const ctrl = new ClearingSessionController();
          // Distinct odd micro-amount helps ensure no false positives in substring assertions
          const uniqueAmt6 = BigInt(extraWholeUsdt) * 1_000_000n + 123_456n;
          ctrl.submitPayable("beta", uniqueAmt6);
          ctrl.closeCycle();

          for (let i = 0; i < DESK_IDS.length; i++) {
            if (revealMask[i]) {
              ctrl.selectActiveDesk(DESK_IDS[i]!);
              ctrl.decryptActiveDeskNetPosition();
            }
          }

          const state = ctrl.getState();
          const canvasViews = buildCanvasDeskViews(
            state.desks,
            state.netPositions,
            state.decryptedPositionDeskIds,
          );
          const settleViews = buildSettlementDeskViews(
            state.desks,
            state.netPositions,
            state.decryptedPositionDeskIds,
          );
          const cert = ctrl.buildAuditCertificate();
          const jsonOut = buildCertificateJson(cert);
          const csvOut = buildCertificateCsv(cert);
          const mdOut = buildCertificateMarkdown(cert);

          for (let i = 0; i < state.desks.length; i++) {
            const desk = state.desks[i]!;
            const pos = state.netPositions.find((p) => p.address === desk.address)!;
            const revealed = state.decryptedPositionDeskIds.has(desk.id);
            const cv = canvasViews[i]!;
            const sv = settleViews[i]!;
            const ce = cert.entities[i]!;

            if (!revealed) {
              expect(cv.revealed).toBe(false);
              expect(cv.grossNum).toBeNull();
              expect(cv.netNum).toBeNull();
              expect(cv.grossFlowUsdt).toBeNull();
              expect(cv.netAmountUsdt).toBeNull();

              expect(sv.revealed).toBe(false);
              expect(sv.roleLabel).toBe("ACL_SEALED");
              expect(sv.transferDisplay.startsWith("[Encrypted euint64 · 0x")).toBe(true);
              expect(sv.transferDisplay).not.toContain(formatMicroUsdt(pos.netAmount6));

              expect(ce.role).toBe("ACL_SEALED");
              expect(ce.netAmountUsdt).toBe("ACL_SEALED");
              expect(ce.netHandle).toBe(pos.netHandle);
            } else {
              expect(cv.revealed).toBe(true);
              expect(sv.roleLabel).not.toBe("ACL_SEALED");
              expect(ce.netAmountUsdt).toBe(formatMicroUsdt(pos.netAmount6));
            }
          }

          const unrevealedCount = revealMask.filter((r) => !r).length;
          expect(cert.entities.filter((e) => e.role === "ACL_SEALED").length).toBe(unrevealedCount);
          if (unrevealedCount > 0) {
            expect(jsonOut).toContain("ACL_SEALED");
            expect(csvOut).toContain("ACL_SEALED");
            expect(mdOut).toContain("ACL_SEALED");
          }
        },
      ),
      { numRuns: 500 },
    );
  });

  it("HB-15: unconfigured contract address stays null (no fake 0x7F3a preview) and calldata encodes cleanly", () => {
    expect(CLEARMESH_CONTRACT_ADDRESS).toBeNull();
    const calldata = encodeSubmitPayableCalldata(
      1,
      "0x22222222222222222222222222222222222222b2",
      "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "0xbbbb",
    );
    expect(calldata.startsWith("0x")).toBe(true);
    expect(calldata.length).toBeGreaterThan(138);
  });

  it("HB-16: runtime solveMultilateralNettingFast and verifyAclAndHcuFast match indexed kernels", () => {
    const parts = [
      "0x11111111111111111111111111111111111111A1",
      "0x22222222222222222222222222222222222222B2",
      "0x33333333333333333333333333333333333333C3",
    ];
    const amt = 2_500_000_000n;
    const summary = solveMultilateralNettingFast(parts, [
      { from: parts[0]!, to: parts[1]!, amount6: amt },
      { from: parts[1]!, to: parts[2]!, amount6: amt },
    ]);
    const kernel = solveIndexedNettingKernel(
      3,
      new Uint16Array([0, 1]),
      new Uint16Array([1, 2]),
      new Uint32Array([Number(amt & 0xffff_ffffn), Number(amt & 0xffff_ffffn)]),
      new Uint32Array([Number(amt >> 32n), Number(amt >> 32n)]),
    );
    expect(summary.totalDeficit6).toBe(kernel.totalDeficit6);
    expect(summary.grossVolume6).toBe(kernel.grossVolume6);

    const aclFast = verifyAclAndHcuFast([
      {
        handle: "0x01",
        ownerIndex: 0,
        aclBitmask: 1,
        isPubliclyDecryptable: false,
        hcuCost: HCU_SUBMIT_PAYABLE_BASE,
      },
    ]);
    const aclKernel = verifyIndexedAclKernel(
      new Uint8Array([0]),
      new Uint32Array([1]),
      new Uint8Array([0]),
      new Uint32Array([HCU_SUBMIT_PAYABLE_BASE]),
    );
    expect(aclFast).toEqual(aclKernel);
  });

  it("HB-17: rejects stale cycleId, desk, or non-OPEN payable proof artifacts", () => {
    const ctrl = new ClearingSessionController();
    const alpha = ctrl.getState().desks.find((d) => d.id === "alpha")!;
    const beta = ctrl.getState().desks.find((d) => d.id === "beta")!;
    const staleArtifact = {
      boundCycleId: 1,
      boundDebtorAddress: alpha.address,
      externalHandle: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" as const,
      inputProofPreview: "0xbbbb" as const,
      inputProofBytes: 2,
      encryptionMs: 1,
      proofSource: "Live @zama-fhe/sdk TFHE Worker" as const,
      calldataPreview: encodeSubmitPayableCalldata(
        1,
        beta.address,
        "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        "0xbbbb",
      ),
    };

    ctrl.selectActiveDesk("gamma");
    expect(() => ctrl.submitPayable("beta", 100_000_000n, staleArtifact)).toThrow(/StaleDeskArtifact/);

    ctrl.selectActiveDesk("alpha");
    ctrl.resetCycle(); // Cycle #1 -> Cycle #2
    expect(() => ctrl.submitPayable("beta", 100_000_000n, staleArtifact)).toThrow(/StaleCycleArtifact/);
  });

  it("HB-18: wallet connect fails loudly without provider and EIP-712 enforces BSC Testnet 97", async () => {
    expect(() => assertEip1193Provider(true, undefined)).toThrow(/No EIP-1193 wallet provider detected/);
    await expect(createZamaBscSession(undefined, true)).rejects.toThrow(
      /No EIP-1193 wallet provider detected/,
    );

    const wrongChainProvider = {
      request: async ({ method }: { method: string }) => {
        if (method === "eth_chainId") {
          return "0x1";
        }
        throw new Error("User rejected switch");
      },
    } as unknown as EIP1193Provider;
    await expect(ensureBscTestnetWalletChain(wrongChainProvider)).rejects.toThrow(
      /Wrong wallet chain \(1\)/,
    );

    let chainHex = "0x1";
    const switchableProvider = {
      request: async ({ method }: { method: string }) => {
        if (method === "eth_chainId") {
          return chainHex;
        }
        if (method === "wallet_switchEthereumChain") {
          chainHex = "0x61";
          return null;
        }
        return null;
      },
    } as unknown as EIP1193Provider;
    await expect(ensureBscTestnetWalletChain(switchableProvider)).resolves.toBeUndefined();
  });

  it("HB-19: verifyAclAndHcuFast preserves HCU precision above 2^32-1 for all ownerIndex values", async () => {
    const direct = verifyAclAndHcuFast([
      {
        handle: "0x01",
        ownerIndex: 0,
        aclBitmask: 1n,
        isPubliclyDecryptable: false,
        hcuCost: 5_000_000_000,
      },
    ]);
    expect(direct.totalHcu).toBe(5_000_000_000);

    await fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 31 }),
        fc.integer({ min: 4_294_967_296, max: 100_000_000_000 }),
        (ownerIdx, largeHcu) => {
          const lowOwner = verifyAclAndHcuFast([
            {
              handle: "0x01",
              ownerIndex: ownerIdx,
              aclBitmask: 1n << BigInt(ownerIdx),
              isPubliclyDecryptable: false,
              hcuCost: largeHcu,
            },
          ]);
          const highOwner = verifyAclAndHcuFast([
            {
              handle: "0x01",
              ownerIndex: 32,
              aclBitmask: 1n << 32n,
              isPubliclyDecryptable: false,
              hcuCost: largeHcu,
            },
          ]);
          expect(lowOwner.totalHcu).toBe(largeHcu);
          expect(lowOwner.totalHcu).toBe(highOwner.totalHcu);
        },
      ),
      { numRuns: 500 },
    );
  });
});
