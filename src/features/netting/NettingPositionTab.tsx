import { KeyRound, Lock, ShieldCheck } from "lucide-react";
import type { ZamaSdkRuntimeStatus } from "../../adapters/zamaSdkClient";
import { formatMicroUsdt } from "../../domain/bigintMath";
import type { ThemeMode } from "../../domain/types";
import type { ClearingWorkspaceState } from "../../services/clearingSession";
import { CapitalEfficiencyCanvas } from "./CapitalEfficiencyCanvas";

interface NettingPositionTabProps {
  readonly workspace: ClearingWorkspaceState;
  readonly sdkStatus: ZamaSdkRuntimeStatus;
  readonly theme: ThemeMode;
  readonly onCloseCycle: () => void;
  readonly onDecryptActivePosition: () => void;
}

export default function NettingPositionTab({
  workspace,
  sdkStatus,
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
              <p className="cm-muted text-xs">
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
                  {activeDecrypted
                    ? "Decrypted in RAM"
                    : sdkStatus.mode === "wallet-eip1193"
                      ? "EIP-712 Decrypt Position"
                      : "Decrypt My Net Position"}
                </span>
              </button>
            </div>
            {sdkStatus.mode !== "wallet-eip1193" && (
              <p className="cm-muted text-xs">
                Local Session Decrypt (Connect Wallet EIP-1193 for Onchain KMS EIP-712).
              </p>
            )}

            {workspace.cycleStatus === "OPEN" ? (
              <p className="cm-muted text-xs">
                Cycle is still OPEN. Close the cycle first so homomorphic net handles can be
                generated and granted strictly to their owning participant.
              </p>
            ) : activeDecrypted ? (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="cm-panel p-3">
                  <div className="cm-muted text-xs">My Net Direction</div>
                  <div
                    className={`${activePos.isCreditor ? "cm-ok" : "cm-warn"} mt-1 text-base font-semibold`}
                  >
                    {activePos.netAmount6 === 0n
                      ? "FLAT (0.00)"
                      : activePos.isCreditor
                        ? "NET CREDITOR (Receive)"
                        : "NET DEBTOR (Pay)"}
                  </div>
                </div>
                <div className="cm-panel p-3">
                  <div className="cm-muted text-xs">My Net Amount</div>
                  <div className="mt-1 text-base font-semibold tabular-num" data-testid="decrypted-net-amount">
                    {formatMicroUsdt(activePos.netAmount6)} cUSDT
                  </div>
                </div>
              </div>
            ) : (
              <div className="cm-muted text-xs">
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
                    <th className="py-2 text-right font-medium">Decrypted State</th>
                  </tr>
                </thead>
                <tbody>
                  {workspace.netPositions.map((pos) => {
                    const desk = workspace.desks.find((d) => d.address === pos.address);
                    const revealed =
                      desk !== undefined && workspace.decryptedPositionDeskIds.has(desk.id);
                    return (
                      <tr key={pos.address} className="cm-border border-b">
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
            <p className="cm-muted text-xs">
              Liquidity saved by multilateral netting: {workspace.liquiditySavedPct.toFixed(1)}%
              less locked capital than gross bilateral settlement.
            </p>
          </div>

          <CapitalEfficiencyCanvas
            desks={workspace.desks}
            positions={workspace.netPositions}
            decryptedDeskIds={workspace.decryptedPositionDeskIds}
            grossVolume6={workspace.grossVolume6}
            netLiquidity6={workspace.netLiquidity6}
            multiplier={workspace.capitalEfficiencyRatio}
            theme={theme}
          />

          <div className="cm-border border-t pt-4">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-sm font-semibold">
                <ShieldCheck className="cm-ok h-4 w-4" />
                <span>ACL Isolation Matrix Verifier</span>
              </div>
              <span className="cm-ok text-xs tabular-num">
                {workspace.aclAudit.violationCount} Violations · {workspace.aclAudit.publicLeakCount} Public Leaks
              </span>
            </div>

            <div className="w-full">
              <table className="w-full table-fixed border-collapse text-center text-[11px] sm:text-xs">
                <thead>
                  <tr className="cm-thead-row">
                    <th className="w-[22%] py-1.5 pr-1 text-left font-medium whitespace-nowrap">
                      Handle
                    </th>
                    {workspace.desks.map((caller) => (
                      <th
                        key={caller.id}
                        className="px-0.5 py-1.5 font-medium whitespace-nowrap sm:px-2"
                      >
                        {caller.label.split(" ")[1]}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {workspace.desks.map((owner, rIdx) => (
                    <tr key={owner.id} className="cm-border border-b">
                      <td className="py-2 pr-1 text-left font-medium whitespace-nowrap">
                        {owner.label.split(" ")[1]} Net
                      </td>
                      {workspace.desks.map((caller, cIdx) => {
                        const allowed = rIdx === cIdx;
                        const pillTone = allowed ? "cm-pill-ok" : "cm-pill-muted";
                        return (
                          <td key={caller.id} className="px-0.5 py-2 sm:px-2">
                            <span
                              className={`${pillTone} inline-flex items-center justify-center gap-1 rounded border px-1 py-0.5 font-medium sm:px-1.5`}
                            >
                              {!allowed && <Lock className="hidden h-3 w-3 sm:inline" />}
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
