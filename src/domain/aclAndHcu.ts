import type { AclAuditSummary, AclHandleEntry, HcuBudgetReport } from "./types";

export const HCU_SUBMIT_PAYABLE_BASE = 135_128;
export const HCU_PER_PARTICIPANT_CLOSE = 84_000;
export const HCU_WATERFALL_STEP = 148_500;
export const HCU_MACRO_AUDIT_OP = 52_000;
export const HCU_NAIVE_MATRIX_CELL = 36_000;
export const HCU_TX_SOFT_CAP = 5_000_000;
export const HCU_TX_HARD_CAP = 20_000_000;

export interface RawAclHandleLog {
  readonly owner: string;
  readonly grantedAddresses: readonly string[];
  readonly isPubliclyDecryptable: boolean;
  readonly hcuCost: number;
}

export function estimateCycleHcu(participantCount: number): HcuBudgetReport {
  const n = Math.max(0, Math.trunc(participantCount));
  const closeCycleHcu = n * HCU_PER_PARTICIPANT_CLOSE;
  const naiveMatrixHcu = n * Math.max(0, n - 1) * 2 * HCU_NAIVE_MATRIX_CELL;
  const savingsRatio = closeCycleHcu > 0
    ? Number((naiveMatrixHcu / closeCycleHcu).toFixed(2))
    : 1;
  return {
    perPayableHcu: HCU_SUBMIT_PAYABLE_BASE,
    closeCycleHcu,
    waterfallStepHcu: HCU_WATERFALL_STEP,
    macroAuditHcu: HCU_MACRO_AUDIT_OP,
    naiveMatrixHcu,
    txSoftCap: HCU_TX_SOFT_CAP,
    txHardCap: HCU_TX_HARD_CAP,
    savingsRatio,
  };
}

/**
 * Naive O(H * P) case-insensitive address-list ACL audit over raw handle logs.
 */
export function verifyAclAndHcuNaive(
  handles: readonly RawAclHandleLog[],
  participants: readonly string[],
): AclAuditSummary {
  let isolatedCount = 0;
  let violationCount = 0;
  let publicLeakCount = 0;
  let totalHcu = 0;

  for (let i = 0; i < handles.length; i++) {
    const entry = handles[i]!;
    totalHcu += entry.hcuCost;
    if (entry.isPubliclyDecryptable) {
      publicLeakCount++;
    }

    const ownerLower = entry.owner.toLowerCase();
    const grantedLower = entry.grantedAddresses.map((addr) => addr.toLowerCase());
    let handleViolated = false;

    for (let p = 0; p < participants.length; p++) {
      const candidate = participants[p]!.toLowerCase();
      if (candidate !== ownerLower && grantedLower.includes(candidate)) {
        violationCount++;
        handleViolated = true;
      }
    }

    if (!handleViolated && !entry.isPubliclyDecryptable) {
      isolatedCount++;
    }
  }

  return {
    totalHandles: handles.length,
    isolatedCount,
    violationCount,
    publicLeakCount,
    totalHcu,
  };
}

/**
 * ClearMesh O(H) BigInt bitmask ACL verifier (safe for arbitrary participant counts >= 32).
 */
export function verifyAclAndHcuFast(
  handles: readonly AclHandleEntry[],
): AclAuditSummary {
  const canUseIndexed32 = handles.every(
    (h) =>
      Number.isInteger(h.ownerIndex) &&
      h.ownerIndex >= 0 &&
      h.ownerIndex < 32 &&
      Number.isInteger(h.hcuCost) &&
      h.hcuCost >= 0 &&
      h.hcuCost <= 0xffff_ffff &&
      (typeof h.aclBitmask === "bigint"
        ? h.aclBitmask >= 0n && h.aclBitmask <= 0xffff_ffffn
        : h.aclBitmask >= 0 && h.aclBitmask <= 0xffff_ffff),
  );

  if (canUseIndexed32) {
    const len = handles.length;
    const ownerIndices = new Uint8Array(len);
    const aclMasks = new Uint32Array(len);
    const publicFlags = new Uint8Array(len);
    const hcuCosts = new Uint32Array(len);
    for (let i = 0; i < len; i++) {
      const h = handles[i]!;
      ownerIndices[i] = h.ownerIndex;
      aclMasks[i] = Number(h.aclBitmask) >>> 0;
      publicFlags[i] = h.isPubliclyDecryptable ? 1 : 0;
      hcuCosts[i] = h.hcuCost >>> 0;
    }
    return verifyIndexedAclKernel(ownerIndices, aclMasks, publicFlags, hcuCosts);
  }

  let isolatedCount = 0;
  let violationCount = 0;
  let publicLeakCount = 0;
  let totalHcu = 0;

  for (let i = 0; i < handles.length; i++) {
    const entry = handles[i]!;
    if (!Number.isInteger(entry.ownerIndex) || entry.ownerIndex < 0) {
      throw new RangeError(`Invalid ownerIndex: ${entry.ownerIndex}`);
    }
    totalHcu += entry.hcuCost;
    const ownerMask = 1n << BigInt(entry.ownerIndex);
    const maskBig = typeof entry.aclBitmask === "bigint"
      ? entry.aclBitmask
      : BigInt(entry.aclBitmask >>> 0);
    let leaked = maskBig & ~ownerMask;
    if (entry.isPubliclyDecryptable) {
      publicLeakCount++;
    }
    if (leaked !== 0n) {
      while (leaked !== 0n) {
        violationCount += Number(leaked & 1n);
        leaked >>= 1n;
      }
    } else if (!entry.isPubliclyDecryptable) {
      isolatedCount++;
    }
  }

  return {
    totalHandles: handles.length,
    isolatedCount,
    violationCount,
    publicLeakCount,
    totalHcu,
  };
}

/**
 * Typed-array O(H) unsigned 32-bit ACL isolation kernel for packed cycle records (0 <= idx < 32).
 */
export function verifyIndexedAclKernel(
  ownerIndices: Uint8Array,
  aclMasks: Uint32Array,
  publicFlags: Uint8Array,
  hcuCosts: Uint32Array,
): AclAuditSummary {
  const len = ownerIndices.length;
  let isolatedCount = 0;
  let violationCount = 0;
  let publicLeakCount = 0;
  let totalHcu = 0;

  for (let i = 0; i < len; i++) {
    const ownerIdx = ownerIndices[i]!;
    if (ownerIdx >= 32) {
      throw new RangeError(`Indexed Uint32 kernel requires ownerIndex < 32, got ${ownerIdx}`);
    }
    totalHcu += hcuCosts[i]!;
    const pub = publicFlags[i]! !== 0;
    if (pub) {
      publicLeakCount++;
    }
    const ownerBit = (1 << ownerIdx) >>> 0;
    const leaked = (aclMasks[i]! & (~ownerBit >>> 0)) >>> 0;
    if (leaked !== 0) {
      let m = leaked;
      while (m !== 0) {
        violationCount += m & 1;
        m >>>= 1;
      }
    } else if (!pub) {
      isolatedCount++;
    }
  }

  return {
    totalHandles: len,
    isolatedCount,
    violationCount,
    publicLeakCount,
    totalHcu,
  };
}
