import { CheckCircle2, Download, ExternalLink, Printer, RotateCcw } from "lucide-react";
import {
  BSC_TESTNET_CUSDC_MOCK,
  BSC_TESTNET_WRAPPERS_REGISTRY,
  bscScanAddressUrl,
} from "../../adapters/clearinghouseAbi";
import { formatMicroUsdt } from "../../domain/bigintMath";
import {
  buildCertificateCsv,
  buildCertificateJson,
  buildCertificateMarkdown,
} from "../../domain/exportAudit";
import type { AuditCertificate } from "../../domain/types";
import type { ClearingWorkspaceState } from "../../services/clearingSession";

interface AtomicSettlementTabProps {
  readonly workspace: ClearingWorkspaceState;
  readonly onSettleActiveDesk: () => void;
  readonly onSettleEntireCycle: () => void;
  readonly onResetCycle: () => void;
  readonly buildCertificate: () => AuditCertificate;
}

function downloadTextFile(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

export default function AtomicSettlementTab({
  workspace,
  onSettleActiveDesk,
  onSettleEntireCycle,
  onResetCycle,
  buildCertificate,
}: AtomicSettlementTabProps) {
  const activeDesk = workspace.desks.find((d) => d.id === workspace.activeDeskId)!;
  const activePos = workspace.netPositions.find((p) => p.address === activeDesk.address)!;

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <section className="cm-panel space-y-4 p-5 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-xl font-semibold">Atomic Net Settlement Console</h2>
              <p className="text-xs" style={{ color: "var(--cm-muted)" }}>
                Net debtors execute 1 cUSDT transfer; net creditors claim from verified pool funds.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={workspace.cycleStatus === "OPEN" || activePos.settled}
                onClick={onSettleActiveDesk}
                className="cm-btn-ghost px-3 text-xs font-medium"
              >
                {activePos.isCreditor ? "claimNetSurplus (Active)" : "settleNetDeficit (Active)"}
              </button>
              <button
                type="button"
                disabled={workspace.cycleStatus !== "CLOSED"}
                onClick={onSettleEntireCycle}
                className="cm-btn-primary px-4 text-xs font-medium"
              >
                Execute Full Atomic Settlement
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="cm-thead-row">
                  <th className="py-2 pr-3 font-medium">Desk</th>
                  <th className="py-2 pr-3 font-medium">Role</th>
                  <th className="py-2 pr-3 font-medium text-right">Net Transfer</th>
                  <th className="py-2 font-medium text-right">Status</th>
                </tr>
              </thead>
              <tbody>
                {workspace.netPositions.map((pos) => (
                  <tr
                    key={pos.address}
                    className="border-b"
                    style={{ borderColor: "var(--cm-border)" }}
                  >
                    <td className="py-2.5 pr-3 font-medium">{pos.label}</td>
                    <td className="py-2.5 pr-3">
                      {pos.netAmount6 === 0n ? "FLAT" : pos.isCreditor ? "CREDITOR" : "DEBTOR"}
                    </td>
                    <td className="py-2.5 pr-3 text-right tabular-num">
                      {pos.isCreditor ? "+" : "-"}
                      {formatMicroUsdt(pos.netAmount6)} cUSDT
                    </td>
                    <td className="py-2.5 text-right font-medium">
                      <span style={{ color: pos.settled ? "var(--cm-ok)" : "var(--cm-muted)" }}>
                        {pos.settled ? "SETTLED" : "PENDING"}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="no-print flex flex-wrap gap-2 border-t pt-4" style={{ borderColor: "var(--cm-border)" }}>
            <button
              type="button"
              onClick={() => {
                const cert = buildCertificate();
                downloadTextFile(
                  `clearmesh-cycle-${cert.cycleId}.json`,
                  buildCertificateJson(cert),
                  "application/json;charset=utf-8",
                );
              }}
              className="cm-btn-ghost inline-flex items-center gap-1.5 px-3 text-xs font-medium"
            >
              <Download className="h-4 w-4" />
              <span>Export JSON</span>
            </button>
            <button
              type="button"
              onClick={() => {
                const cert = buildCertificate();
                downloadTextFile(
                  `clearmesh-cycle-${cert.cycleId}.csv`,
                  buildCertificateCsv(cert),
                  "text/csv;charset=utf-8",
                );
              }}
              className="cm-btn-ghost inline-flex items-center gap-1.5 px-3 text-xs font-medium"
            >
              <Download className="h-4 w-4" />
              <span>Export Safe CSV</span>
            </button>
            <button
              type="button"
              onClick={() => {
                const cert = buildCertificate();
                downloadTextFile(
                  `clearmesh-cycle-${cert.cycleId}.md`,
                  buildCertificateMarkdown(cert),
                  "text/markdown;charset=utf-8",
                );
              }}
              className="cm-btn-ghost inline-flex items-center gap-1.5 px-3 text-xs font-medium"
            >
              <Download className="h-4 w-4" />
              <span>Export Markdown</span>
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="cm-btn-ghost inline-flex items-center gap-1.5 px-3 text-xs font-medium"
            >
              <Printer className="h-4 w-4" />
              <span>Print / PDF</span>
            </button>
            <button
              type="button"
              onClick={onResetCycle}
              className="cm-btn-ghost ml-auto inline-flex items-center gap-1.5 px-3 text-xs font-medium"
            >
              <RotateCcw className="h-4 w-4" />
              <span>New Cycle</span>
            </button>
          </div>
        </section>

        <section className="cm-panel space-y-4 p-5 lg:col-span-5">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-5 w-5" style={{ color: "var(--cm-ok)" }} />
            <h2 className="text-xl font-semibold">Zero-Sum Multilateral Proof</h2>
          </div>

          <div className="cm-subpanel space-y-2.5 p-4 text-sm tabular-num">
            <div className="flex justify-between">
              <span style={{ color: "var(--cm-muted)" }}>Sum of Net Deficits</span>
              <span className="font-semibold">{formatMicroUsdt(workspace.netLiquidity6)} cUSDT</span>
            </div>
            <div className="flex justify-between">
              <span style={{ color: "var(--cm-muted)" }}>Sum of Net Surpluses</span>
              <span className="font-semibold">{formatMicroUsdt(workspace.netLiquidity6)} cUSDT</span>
            </div>
            <div
              className="flex justify-between border-t pt-2"
              style={{ borderColor: "var(--cm-border)" }}
            >
              <span style={{ color: "var(--cm-muted)" }}>Conservation Residual</span>
              <span className="font-semibold" style={{ color: "var(--cm-ok)" }}>
                {formatMicroUsdt(workspace.conservationResidual6)} cUSDT
              </span>
            </div>
            <div className="flex justify-between">
              <span style={{ color: "var(--cm-muted)" }}>Gross Volume Settled</span>
              <span className="font-semibold">{formatMicroUsdt(workspace.grossVolume6)} cUSDT</span>
            </div>
            <div className="flex justify-between">
              <span style={{ color: "var(--cm-muted)" }}>Capital Multiplier</span>
              <span className="font-semibold" style={{ color: "var(--cm-accent)" }}>
                {workspace.capitalEfficiencyRatio.toFixed(2)}x
              </span>
            </div>
          </div>

          <div className="cm-subpanel space-y-2 p-4 text-xs">
            <div className="font-semibold">BscScan Testnet (Chain ID 97) Verification</div>
            <div className="flex items-center justify-between gap-2">
              <span style={{ color: "var(--cm-muted)" }}>cUSDCMock (ERC-7984)</span>
              <a
                href={bscScanAddressUrl(BSC_TESTNET_CUSDC_MOCK)}
                target="_blank"
                rel="noreferrer"
                className="hash-code inline-flex items-center gap-1 underline"
                style={{ color: "var(--cm-accent)" }}
              >
                <span>0xbD87...9e78</span>
                <ExternalLink className="h-3 w-3" />
              </a>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span style={{ color: "var(--cm-muted)" }}>Wrappers Registry</span>
              <a
                href={bscScanAddressUrl(BSC_TESTNET_WRAPPERS_REGISTRY)}
                target="_blank"
                rel="noreferrer"
                className="hash-code inline-flex items-center gap-1 underline"
                style={{ color: "var(--cm-accent)" }}
              >
                <span>0x84c5...Db43</span>
                <ExternalLink className="h-3 w-3" />
              </a>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
