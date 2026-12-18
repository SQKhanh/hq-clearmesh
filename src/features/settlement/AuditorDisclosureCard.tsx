import { useState } from "react";
import { Eye, Lock } from "lucide-react";
import { isValidEvmAddress } from "../../adapters/clearinghouseAbi";
import { buildEdgeDisclosureViews } from "../../domain/confidentialView";
import type { ClearingWorkspaceState } from "../../services/clearingSession";

interface AuditorDisclosureCardProps {
  readonly workspace: ClearingWorkspaceState;
  readonly onGrantAuditor: (edgeIndex: number, auditorAddress: string) => void;
}

const DEFAULT_AUDITOR_ADDR = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";

export function AuditorDisclosureCard({
  workspace,
  onGrantAuditor,
}: AuditorDisclosureCardProps) {
  const [selectedEdgeIdx, setSelectedEdgeIdx] = useState(0);
  const [auditorInput, setAuditorInput] = useState(DEFAULT_AUDITOR_ADDR);
  const [inspectAsAuditor, setInspectAsAuditor] = useState(false);

  const activeDesk = workspace.desks.find((d) => d.id === workspace.activeDeskId)!;
  const safeIdx = selectedEdgeIdx < workspace.rawEdges.length ? selectedEdgeIdx : 0;
  const auditorViewer =
    inspectAsAuditor && isValidEvmAddress(auditorInput.trim())
      ? (auditorInput.trim() as `0x${string}`)
      : null;

  const edgeViews = buildEdgeDisclosureViews(
    workspace.desks,
    workspace.rawEdges,
    workspace.commitments,
    workspace.singlePermitActive,
    workspace.activeDeskId,
    auditorViewer,
  );

  return (
    <section className="cm-panel space-y-4 p-5 lg:col-span-6" data-testid="auditor-disclosure-card">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-lg font-semibold">Scoped Auditor Selective Disclosure</h3>
          <p className="cm-muted text-xs">
            Only edge debtor/creditor may grant single-edge FHE.allow; ungranted edges stay
            ACL_DENIED.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setInspectAsAuditor((v) => !v)}
          data-testid="toggle-auditor-view-btn"
          className={
            `${inspectAsAuditor ? "cm-pill-accent border" : "cm-btn-ghost"} ` +
            "inline-flex min-h-[44px] items-center gap-1.5 rounded px-3 text-xs font-medium"
          }
        >
          {inspectAsAuditor ? <Eye className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}
          <span>{inspectAsAuditor ? "Viewing as Auditor" : "Viewing as Active Desk"}</span>
        </button>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="text-xs font-medium">
          Target Bilateral Edge
          <select
            aria-label="Target bilateral edge"
            value={safeIdx}
            onChange={(e) => setSelectedEdgeIdx(Number(e.target.value))}
            className="cm-input mt-1 w-full px-2.5 text-xs"
          >
            {workspace.commitments.map((c) => {
              const owned =
                c.debtor === activeDesk.address || c.creditor === activeDesk.address;
              const dShort = c.debtorLabel.split(" ")[1];
              const cShort = c.creditorLabel.split(" ")[1];
              return (
                <option key={c.id} value={c.index}>
                  Edge #{c.index + 1}: {dShort} -&gt; {cShort} {owned ? "(Owned)" : "(Peer)"}
                </option>
              );
            })}
          </select>
        </label>

        <label className="text-xs font-medium">
          Auditor EVM Address (FHE.allow)
          <input
            type="text"
            value={auditorInput}
            onChange={(e) => setAuditorInput(e.target.value)}
            className="cm-input hash-code mt-1 w-full px-2.5 text-xs"
            placeholder="0x7099..."
          />
        </label>
      </div>

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => onGrantAuditor(safeIdx, auditorInput.trim())}
          data-testid="grant-auditor-btn"
          className="cm-btn-primary px-4 text-xs font-medium"
        >
          Grant Edge #{safeIdx + 1} FHE.allow
        </button>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="cm-thead-row">
              <th className="py-2 pr-2 font-medium">Edge</th>
              <th className="py-2 pr-2 font-medium">Grants</th>
              <th className="py-2 text-right font-medium">Read Result</th>
            </tr>
          </thead>
          <tbody>
            {edgeViews.map((ev) => {
              const open = ev.accessStatus !== "ACL_SEALED";
              const dShort = ev.debtorLabel.split(" ")[1];
              const cShort = ev.creditorLabel.split(" ")[1];
              return (
                <tr key={ev.index} className="cm-border border-b">
                  <td className="py-2 pr-2 font-medium">
                    #{ev.index + 1} {dShort} -&gt; {cShort}
                  </td>
                  <td className="py-2 pr-2 tabular-num">
                    {ev.disclosedAuditors.length > 0
                      ? `${ev.disclosedAuditors.length} auditor`
                      : "0"}
                  </td>
                  <td
                    className="py-2 text-right tabular-num"
                    data-testid={`auditor-edge-read-${ev.index}`}
                  >
                    <span className={open ? "cm-ok font-semibold" : "cm-muted hash-code"}>
                      {ev.amountDisplay}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
