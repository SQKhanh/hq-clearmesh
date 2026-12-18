import { KeyRound, Lock, ShieldCheck } from "lucide-react";
import { formatMicroUsdt } from "../../domain/bigintMath";
import type { ThemeMode } from "../../domain/types";
import type { ClearingWorkspaceState } from "../../services/clearingSession";
import { CapitalEfficiencyCanvas } from "./CapitalEfficiencyCanvas";

interface NettingPositionTabProps {
  readonly workspace: ClearingWorkspaceState;
  readonly theme: ThemeMode;
  readonly onCloseCycle: () => void;
  readonly onDecryptActivePosition: () => void;
}

export default function NettingPositionTab({
  workspace,
  theme,
  onCloseCycle,
  onDecryptActivePosition,
}: NettingPositionTabProps) {
  const activeDesk = workspace.desks.find((d) => d.id === workspace.activeDeskId)!;
  const activePos = workspace.netPositions.find((p) => p.address === activeDesk.address)!;
  const activeDecrypted = workspace.decryptedPositionDeskIds.has(workspace.activeDeskId);

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <section className="cm-panel space-y-4 p-5 lg:col-span-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-xl font-semibold">FHE Homomorphic Netting</h2>
              <p className="text-xs" style={{ color: "var(--cm-muted)" }}>
                Branchless FHE.ge + FHE.select computes private net balances in O(N) HCU.
              </p>
            </div>
            <button
              type="button"
              disabled={workspace.cycleStatus !== "OPEN"}
              onClick={onCloseCycle}
              className="cm-btn-primary px-4 text-sm font-medium"
            >
              {workspace.cycleStatus === "OPEN" ? "Close Cycle & Net" : `Cycle ${workspace.cycleStatus}`}
            </button>
          </div>

          <div className="cm-subpanel space-y-3 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-sm font-semibold">
                Private Signer View: {activeDesk.label}
              </div>
              <button
                type="button"
                disabled={workspace.cycleStatus === "OPEN"}
                onClick={onDecryptActivePosition}
                className="cm-btn-ghost inline-flex items-center gap-1.5 px-3 text-xs font-medium"
              >
                <KeyRound className="h-4 w-4" />
                <span>
                  {activeDecrypted ? "Decrypted in RAM" : "Decrypt My Net Position"}
                </span>
              </button>
            </div>

            {workspace.cycleStatus === "OPEN" ? (
              <p className="text-xs" style={{ color: "var(--cm-muted)" }}>
                Cycle is still OPEN. Close the cycle first so homomorphic net handles can be
                generated and granted strictly to their owning participant.
              </p>
            ) : activeDecrypted ? (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="cm-panel p-3">
                  <div className="text-xs" style={{ color: "var(--cm-muted)" }}>
                    My Net Direction
                  </div>
                  <div
                    className="mt-1 text-base font-semibold"
                    style={{
                      color: activePos.isCreditor ? "var(--cm-ok)" : "var(--cm-warn)",
                    }}
                  >
                    {activePos.netAmount6 === 0n
                      ? "FLAT (0.00)"
                      : activePos.isCreditor
                        ? "NET CREDITOR (Receive)"
                        : "NET DEBTOR (Pay)"}
                  </div>
                </div>
                <div className="cm-panel p-3">
                  <div className="text-xs" style={{ color: "var(--cm-muted)" }}>
                    My Net Amount
                  </div>
                  <div className="mt-1 text-base font-semibold tabular-num" data-testid="decrypted-net-amount">
                    {formatMicroUsdt(activePos.netAmount6)} cUSDT
                  </div>
                </div>
              </div>
            ) : (
              <div className="text-xs" style={{ color: "var(--cm-muted)" }}>
                Handle <span className="hash-code">{activePos.netHandle.slice(0, 14)}...</span> is
                encrypted. Only {activeDesk.label} holds FHE.allow ACL access.
              </div>
            )}
          </div>

          <div>
            <h3 className="mb-2 text-sm font-semibold">Participant Net Handles (Isolated by ACL)</h3>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="cm-thead-row">
                    <th className="py-2 pr-3 font-medium">Entity</th>
                    <th className="py-2 pr-3 font-medium">Net Handle</th>
                    <th className="py-2 font-medium text-right">Decrypted State</th>
                  </tr>
                </thead>
                <tbody>
                  {workspace.netPositions.map((pos) => {
                    const desk = workspace.desks.find((d) => d.address === pos.address);
                    const revealed =
                      desk !== undefined && workspace.decryptedPositionDeskIds.has(desk.id);
                    return (
                      <tr
                        key={pos.address}
                        className="border-b"
                        style={{ borderColor: "var(--cm-border)" }}
                      >
                        <td className="py-2 pr-3 font-medium">{pos.label.split(" ")[1]}</td>
                        <td className="hash-code py-2 pr-3">
                          {pos.netHandle.slice(0, 10)}...{pos.netHandle.slice(-6)}
                        </td>
                        <td className="py-2 text-right tabular-num">
                          {revealed
                            ? `${pos.isCreditor ? "+" : "-"}${formatMicroUsdt(pos.netAmount6)} cUSDT`
                            : "ACL_SEALED"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </section>

        <section className="cm-panel space-y-5 p-5 lg:col-span-6">
          <div>
            <h2 className="text-xl font-semibold">Capital Efficiency Multiplier</h2>
            <p className="text-xs" style={{ color: "var(--cm-muted)" }}>
              Liquidity saved by multilateral netting: {workspace.liquiditySavedPct.toFixed(1)}%
              less locked capital than gross bilateral settlement.
            </p>
          </div>

          <CapitalEfficiencyCanvas
            positions={workspace.netPositions}
            grossVolume6={workspace.grossVolume6}
            netLiquidity6={workspace.netLiquidity6}
            multiplier={workspace.capitalEfficiencyRatio}
            theme={theme}
          />

          <div className="border-t pt-4" style={{ borderColor: "var(--cm-border)" }}>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-sm font-semibold">
                <ShieldCheck className="h-4 w-4" style={{ color: "var(--cm-ok)" }} />
                <span>ACL Isolation Matrix Verifier</span>
              </div>
              <span className="text-xs tabular-num" style={{ color: "var(--cm-ok)" }}>
                {workspace.aclAudit.violationCount} Violations · {workspace.aclAudit.publicLeakCount} Public Leaks
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-center text-xs">
                <thead>
                  <tr className="cm-thead-row">
                    <th className="py-1.5 pr-2 text-left font-medium">Owner Handle \ Caller</th>
                    {workspace.desks.map((caller) => (
                      <th key={caller.id} className="px-2 py-1.5 font-medium">
                        {caller.label.split(" ")[1]}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {workspace.desks.map((owner, rIdx) => (
                    <tr
                      key={owner.id}
                      className="border-b"
                      style={{ borderColor: "var(--cm-border)" }}
                    >
                      <td className="py-2 pr-2 text-left font-medium">
                        {owner.label.split(" ")[1]} Net
                      </td>
                      {workspace.desks.map((caller, cIdx) => {
                        const allowed = rIdx === cIdx;
                        return (
                          <td key={caller.id} className="px-2 py-2">
                            <span
                              className="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-xs font-medium"
                              style={{
                                backgroundColor: allowed
                                  ? "var(--cm-ok-soft)"
                                  : "var(--cm-surface-2)",
                                borderColor: "var(--cm-border)",
                                color: allowed ? "var(--cm-ok)" : "var(--cm-muted)",
                              }}
                            >
                              {!allowed && <Lock className="h-3 w-3" />}
                              <span>{allowed ? "ALLOW" : "DENIED"}</span>
                            </span>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
