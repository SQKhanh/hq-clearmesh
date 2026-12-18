import type { AclAuditSummary, AclHandleEntry, HcuBudgetReport } from "./types";

export const HCU_SUBMIT_PAYABLE_BASE = 135_128;
export const HCU_PER_PARTICIPANT_CLOSE = 84_000;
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
 * ClearMesh O(H) single-instruction bitmask ACL verifier.
 */
export function verifyAclAndHcuFast(
  handles: readonly AclHandleEntry[],
): AclAuditSummary {
  let isolatedCount = 0;
  let violationCount = 0;
  let publicLeakCount = 0;
  let totalHcu = 0;

  for (let i = 0; i < handles.length; i++) {
    const entry = handles[i]!;
    totalHcu += entry.hcuCost;
    const ownerMask = 1 << entry.ownerIndex;
    const leakedBits = entry.aclBitmask & ~ownerMask;
    if (entry.isPubliclyDecryptable) {
      publicLeakCount++;
    }
    if (leakedBits !== 0) {
      let tmp = leakedBits >>> 0;
      while (tmp !== 0) {
        violationCount += tmp & 1;
        tmp >>>= 1;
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
 * Typed-array O(H) ACL isolation kernel over packed handle records.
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
    totalHcu += hcuCosts[i]!;
    const pub = publicFlags[i]! !== 0;
    if (pub) {
      publicLeakCount++;
    }
    const leaked = aclMasks[i]! & ~(1 << ownerIndices[i]!);
    if (leaked !== 0) {
      let m = leaked >>> 0;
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
