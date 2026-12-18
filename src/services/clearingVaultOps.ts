import { HCU_SUBMIT_PAYABLE_BASE } from "../domain/aclAndHcu";
import {
  MAX_OPERATOR_TTL_SECONDS,
  formatMicroUsdt,
  quoteUnwrap6To18,
  quoteWrap18To6,
  validateOperatorExpiry,
} from "../domain/bigintMath";
import type { RawPayableEdge } from "../domain/types";
import { recomputeDerivedWorkspace } from "./clearingFixtures";
import type { ClearingWorkspaceState, PayableProofArtifact } from "./clearingPresets";

export function applyVaultBalanceDeltaOp(
  state: ClearingWorkspaceState,
  settled: ReadonlyMap<string, boolean>,
  proofArtifacts: ReadonlyMap<number, PayableProofArtifact>,
  disclosedMap: ReadonlyMap<number, readonly `0x${string}`[]>,
  delta18: bigint,
  delta6: bigint,
  message: string,
): ClearingWorkspaceState {
  const desks = state.desks.map((desk) => {
    if (desk.id !== state.activeDeskId) {
      return desk;
    }
    if (delta18 < 0n && desk.underlyingBalance18 < -delta18) {
      throw new RangeError("Insufficient BEP-20 USDT balance for wrap");
    }
    if (delta6 < 0n && desk.wrappedBalance6 < -delta6) {
      throw new RangeError("Insufficient encrypted cUSDT balance for unwrap");
    }
    return {
      ...desk,
      underlyingBalance18: desk.underlyingBalance18 + delta18,
      wrappedBalance6: desk.wrappedBalance6 + delta6,
    };
  });
  return recomputeDerivedWorkspace(
    {
      ...state,
      desks,
      lastActionMessage: message,
    },
    settled,
    proofArtifacts,
    disclosedMap,
  );
}

export function wrapUnderlyingOp(
  state: ClearingWorkspaceState,
  settled: ReadonlyMap<string, boolean>,
  proofArtifacts: ReadonlyMap<number, PayableProofArtifact>,
  disclosedMap: ReadonlyMap<number, readonly `0x${string}`[]>,
  amount18: bigint,
): ClearingWorkspaceState {
  const quote = quoteWrap18To6(amount18);
  if (quote.confidentialOutput6 <= 0n) {
    throw new RangeError("Wrap amount below minimum 1 micro-cUSDT (10^12 wei)");
  }
  return applyVaultBalanceDeltaOp(
    state,
    settled,
    proofArtifacts,
    disclosedMap,
    -quote.consumedUnderlying18,
    quote.confidentialOutput6,
    `Wrapped ${formatMicroUsdt(quote.confidentialOutput6)} cUSDT (6 decimals).`,
  );
}

export function unwrapCUsdtOp(
  state: ClearingWorkspaceState,
  settled: ReadonlyMap<string, boolean>,
  proofArtifacts: ReadonlyMap<number, PayableProofArtifact>,
  disclosedMap: ReadonlyMap<number, readonly `0x${string}`[]>,
  amount6: bigint,
): ClearingWorkspaceState {
  if (amount6 <= 0n) {
    throw new RangeError("Unwrap amount must be greater than 0");
  }
  return applyVaultBalanceDeltaOp(
    state,
    settled,
    proofArtifacts,
    disclosedMap,
    quoteUnwrap6To18(amount6),
    -amount6,
    `Unwrapped ${formatMicroUsdt(amount6)} cUSDT back to BEP-20 USDT.`,
  );
}

export function setOperatorTtlOp(
  state: ClearingWorkspaceState,
  ttlSeconds: number,
): ClearingWorkspaceState {
  const nowSec = Math.floor(Date.now() / 1000);
  if (ttlSeconds === 0) {
    return {
      ...state,
      operatorUntilSec: 0,
      lastActionMessage: "Clearinghouse ERC-7984 operator permission revoked.",
    };
  }
  if (ttlSeconds > MAX_OPERATOR_TTL_SECONDS) {
    throw new RangeError(`Operator TTL capped at ${MAX_OPERATOR_TTL_SECONDS}s (24h).`);
  }
  const untilSec = nowSec + ttlSeconds;
  const check = validateOperatorExpiry(nowSec, untilSec);
  if (!check.valid) {
    throw new RangeError(check.reason);
  }
  return {
    ...state,
    operatorUntilSec: untilSec,
    lastActionMessage: `Short-expiry ERC-7984 operator set for ${ttlSeconds}s.`,
  };
}

export function submitPayableOp(
  state: ClearingWorkspaceState,
  settled: ReadonlyMap<string, boolean>,
  proofArtifacts: Map<number, PayableProofArtifact>,
  disclosedMap: ReadonlyMap<number, readonly `0x${string}`[]>,
  creditorId: string,
  amount6: bigint,
  proofArtifact?: PayableProofArtifact,
): ClearingWorkspaceState {
  if (state.cycleStatus !== "OPEN") {
    throw new Error("WrongCycleState: Cycle must be OPEN to submit payables");
  }
  const debtor = state.desks.find((d) => d.id === state.activeDeskId);
  const creditor = state.desks.find((d) => d.id === creditorId);
  if (!debtor || !creditor || debtor.id === creditor.id) {
    throw new Error("Invalid debtor or creditor desk");
  }
  if (amount6 <= 0n) {
    throw new RangeError("Encrypted payable amount must be > 0");
  }
  if (proofArtifact) {
    if (proofArtifact.boundCycleId !== state.cycleId) {
      throw new Error(
        `StaleCycleArtifact: Expected cycle #${proofArtifact.boundCycleId}, active cycle is #${state.cycleId}`,
      );
    }
    if (proofArtifact.boundDebtorAddress.toLowerCase() !== debtor.address.toLowerCase()) {
      throw new Error(
        `StaleDeskArtifact: Proof bound to ${proofArtifact.boundDebtorAddress}, active debtor is ${debtor.address}`,
      );
    }
    proofArtifacts.set(state.rawEdges.length, proofArtifact);
  }
  const nextEdges: RawPayableEdge[] = [
    ...state.rawEdges,
    {
      from: debtor.address,
      to: creditor.address,
      amount6,
    },
  ];
  const hcuTxt = HCU_SUBMIT_PAYABLE_BASE.toLocaleString("en-US");
  const srcLabel = proofArtifact?.proofSource ?? "Local Deterministic Fallback";
  return recomputeDerivedWorkspace(
    {
      ...state,
      rawEdges: nextEdges,
      lastActionMessage: `Submitted O(1) payable (${hcuTxt} HCU, ${srcLabel}) ${debtor.id} -> ${creditor.id}.`,
    },
    settled,
    proofArtifacts,
    disclosedMap,
  );
}
