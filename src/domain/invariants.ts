import { MAX_UINT64 } from "./bigintMath";
import { HCU_SUBMIT_PAYABLE_BASE, HCU_TX_HARD_CAP } from "./aclAndHcu";
import type { AclAuditSummary, NettingSummary } from "./types";

export interface InvariantCheckResult {
  readonly ok: boolean;
  readonly violations: readonly string[];
}

export function verifyNettingInvariants(
  summary: NettingSummary,
  aclAudit?: AclAuditSummary,
): InvariantCheckResult {
  const violations: string[] = [];

  if (summary.conservationResidual6 !== 0n) {
    violations.push(`IMP-1 residual non-zero: ${summary.conservationResidual6.toString()}`);
  }
  if (summary.totalDeficit6 !== summary.totalSurplus6) {
    violations.push("IMP-1 deficit != surplus");
  }
  if (summary.totalDeficit6 < 0n || summary.totalDeficit6 > summary.grossVolume6) {
    violations.push("IMP-2 net liquidity out of [0, grossVolume] bounds");
  }
  if (summary.totalDeficit6 > 0n && summary.capitalEfficiencyRatio < 1) {
    violations.push("IMP-2 capital efficiency < 1x");
  }

  for (const [id, val] of summary.inflows.entries()) {
    if (val < 0n || val > MAX_UINT64) {
      violations.push(`IMP-4 inflow overflow for ${id}`);
    }
  }
  for (const [id, val] of summary.outflows.entries()) {
    if (val < 0n || val > MAX_UINT64) {
      violations.push(`IMP-4 outflow overflow for ${id}`);
    }
  }

  if (aclAudit) {
    if (aclAudit.violationCount > 0 || aclAudit.publicLeakCount > 0) {
      violations.push("IMP-3 ACL non-interference or public-decrypt leak detected");
    }
    if (HCU_SUBMIT_PAYABLE_BASE > HCU_TX_HARD_CAP) {
      violations.push("IMP-5 per-payable HCU exceeds hard cap");
    }
  }

  return {
    ok: violations.length === 0,
    violations,
  };
}
