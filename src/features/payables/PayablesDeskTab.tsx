import { useState } from "react";
import { Lock, Send } from "lucide-react";
import { HCU_TX_SOFT_CAP } from "../../domain/aclAndHcu";
import { parseDecimalToMicroUsdt } from "../../domain/bigintMath";
import { buildEdgeDisclosureViews } from "../../domain/confidentialView";
import type { ClearingWorkspaceState } from "../../services/clearingSession";

interface PayablesDeskTabProps {
  readonly workspace: ClearingWorkspaceState;
  readonly isEncrypting: boolean;
  readonly onSubmitPayable: (creditorId: string, amount6: bigint) => void;
}

export default function PayablesDeskTab({
  workspace,
  isEncrypting,
  onSubmitPayable,
}: PayablesDeskTabProps) {
  const counterparties = workspace.desks.filter((d) => d.id !== workspace.activeDeskId);
  const [creditorId, setCreditorId] = useState(counterparties[0]?.id ?? "beta");
  const [amountInput, setAmountInput] = useState("1250");
  const [formErr, setFormErr] = useState<string | null>(null);

  const selectedCreditor = counterparties.some((d) => d.id === creditorId)
    ? creditorId
    : counterparties[0]?.id ?? "beta";

  const activeDesk = workspace.desks.find((d) => d.id === workspace.activeDeskId)!;
  const hcuRatioPct = Math.min(
    100,
    Math.round((workspace.hcuBudget.perPayableHcu / HCU_TX_SOFT_CAP) * 1000) / 10,
  );
  const closeRatioPct = Math.min(
    100,
    Math.round((workspace.hcuBudget.closeCycleHcu / HCU_TX_SOFT_CAP) * 1000) / 10,
  );
  const naivePct = Math.min(
    100,
    Math.round((workspace.hcuBudget.naiveMatrixHcu / HCU_TX_SOFT_CAP) * 1000) / 10,
  );

  const handleSubmit = () => {
    setFormErr(null);
    try {
      const amt6 = parseDecimalToMicroUsdt(amountInput);
      onSubmitPayable(selectedCreditor, amt6);
    } catch (err) {
      setFormErr(err instanceof Error ? err.message : "Invalid payable amount");
    }
  };

  const latestEdge = workspace.commitments[workspace.commitments.length - 1];
  const edgeViews = buildEdgeDisclosureViews(
    workspace.desks,
    workspace.rawEdges,
    workspace.commitments,
    workspace.singlePermitActive,
    workspace.activeDeskId,
  );

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <section className="cm-panel space-y-4 p-5 lg:col-span-5">
          <div>
            <h2 className="text-xl font-semibold">Submit Encrypted Payable</h2>
            <p className="cm-muted mt-1 text-sm">
              Debtor <span className="font-medium">{activeDesk.label}</span> encrypts an{" "}
              <span className="hash-code">externalEuint64</span> obligation in O(1) HCU via{" "}
              <span className="hash-code">@zama-fhe/sdk</span>.
            </p>
          </div>

          <label className="block text-sm font-medium">
            Creditor Counterparty
            <select
              value={selectedCreditor}
              onChange={(e) => setCreditorId(e.target.value)}
              className="cm-input mt-1.5 w-full px-3 text-sm"
            >
              {counterparties.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
          </label>

          <label className="block text-sm font-medium">
            Confidential Payable Amount (cUSDT)
            <input
              type="text"
              value={amountInput}
              onChange={(e) => setAmountInput(e.target.value)}
              className="cm-input mt-1.5 w-full px-3 text-base tabular-num"
            />
          </label>

          {formErr && (
            <div className="cm-pill-err rounded border px-3 py-2 text-sm">{formErr}</div>
          )}

          <button
            type="button"
            disabled={workspace.cycleStatus !== "OPEN" || isEncrypting}
            onClick={handleSubmit}
            className="cm-btn-primary inline-flex w-full items-center justify-center gap-2 px-4 text-sm font-medium"
          >
            <Send className="h-4 w-4" />
            <span>
              {isEncrypting
                ? "Encrypting via @zama-fhe/sdk Worker..."
                : "Encrypt & Submit externalEuint64 Payable"}
            </span>
          </button>

          <div className="cm-subpanel space-y-3 p-4">
            <div className="flex items-center justify-between text-xs font-semibold">
              <span>HCU Transaction Budget (vs 5M Soft Cap)</span>
              <span className="cm-ok tabular-num">O(1) Constant</span>
            </div>

            <div>
              <div className="flex justify-between text-xs tabular-num">
                <span>submitEncryptedPayable (O(1))</span>
                <span>
                  {workspace.hcuBudget.perPayableHcu.toLocaleString("en-US")} HCU ({hcuRatioPct}%)
                </span>
              </div>
              <progress
                className="cm-progress cm-progress-accent mt-1"
                value={Math.max(4, hcuRatioPct)}
                max={100}
                aria-label="Per payable HCU budget usage"
              />
            </div>

            <div>
              <div className="flex justify-between text-xs tabular-num">
                <span>closeCycle ({workspace.desks.length} desks, O(N))</span>
                <span>
                  {workspace.hcuBudget.closeCycleHcu.toLocaleString("en-US")} HCU ({closeRatioPct}%)
                </span>
              </div>
              <progress
                className="cm-progress cm-progress-ok mt-1"
                value={Math.max(6, closeRatioPct)}
                max={100}
                aria-label="Close cycle HCU budget usage"
              />
            </div>

            <div>
              <div className="cm-warn flex justify-between text-xs tabular-num">
                <span>Naive O(N^2) Matrix Baseline</span>
                <span>
                  {workspace.hcuBudget.naiveMatrixHcu.toLocaleString("en-US")} HCU ({naivePct}%)
                </span>
              </div>
              <progress
                className="cm-progress cm-progress-warn mt-1"
                value={Math.max(8, naivePct)}
                max={100}
                aria-label="Naive matrix HCU comparison"
              />
            </div>
          </div>
        </section>

        <section className="cm-panel space-y-4 p-5 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-xl font-semibold">Anonymous Ciphertext Commitment Graph</h2>
              <p className="cm-muted text-xs">
                Public chain state exposes only ciphertext handles (0x...) — zero bilateral amounts.
              </p>
            </div>
            <span className="cm-border inline-flex items-center gap-1.5 rounded border px-2.5 py-1 text-xs font-medium tabular-num">
              <Lock className="cm-accent h-3.5 w-3.5" />
              <span>{workspace.commitments.length} Encrypted Edges</span>
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="cm-thead-row">
                  <th className="py-2 pr-3 font-medium">#</th>
                  <th className="py-2 pr-3 font-medium">Debtor</th>
                  <th className="py-2 pr-3 font-medium">Creditor</th>
                  <th className="py-2 pr-3 font-medium">Ciphertext Handle (euint64)</th>
                  <th className="py-2 pr-3 font-medium">My Amount (Permit)</th>
                  <th className="py-2 pr-3 font-medium">Proof Provenance</th>
                  <th className="py-2 text-right font-medium">HCU</th>
                </tr>
              </thead>
              <tbody>
                {workspace.commitments.map((edge, idx) => {
                  const view = edgeViews[idx];
                  const unlocked = view?.accessStatus === "PARTY_UNLOCKED";
                  return (
                    <tr key={edge.id} className="cm-border border-b">
                      <td className="py-2.5 pr-3 tabular-num">{edge.index + 1}</td>
                      <td className="py-2.5 pr-3 font-medium">{edge.debtorLabel.split(" ")[1]}</td>
                      <td className="py-2.5 pr-3 font-medium">{edge.creditorLabel.split(" ")[1]}</td>
                      <td className="hash-code py-2.5 pr-3">
                        {edge.ciphertextHandle.slice(0, 12)}...{edge.ciphertextHandle.slice(-6)}
                      </td>
                      <td className="py-2.5 pr-3 tabular-num" data-testid={`edge-amt-${edge.index}`}>
                        <span className={unlocked ? "cm-ok font-semibold" : "cm-muted hash-code"}>
                          {view?.amountDisplay ?? "ACL_SEALED"}
                        </span>
                      </td>
                      <td className="py-2.5 pr-3 tabular-num">
                        <div className="font-medium">
                          {edge.proofSource === "Live @zama-fhe/sdk TFHE Worker"
                            ? "Live TFHE Worker"
                            : edge.proofSource === "Cycle Preset Ciphertext"
                              ? "SEALED (Preset)"
                              : "Local Fallback"}
                        </div>
                        <div className="cm-muted">
                          {edge.inputProofBytes}B proof · {edge.encryptionMs}ms
                        </div>
                      </td>
                      <td className="py-2.5 text-right tabular-num">
                        {edge.hcuCost.toLocaleString("en-US")}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {latestEdge && (
            <div className="cm-subpanel space-y-1 p-3 text-xs" data-testid="latest-edge-proof-box">
              <div className="flex flex-wrap items-center justify-between gap-2 font-medium">
                <span>Latest Proof Source: {latestEdge.proofSource}</span>
                <span className="tabular-num">
                  inputProof: {latestEdge.inputProofBytes} bytes · {latestEdge.encryptionMs}ms
                </span>
              </div>
              <div className="cm-muted hash-code truncate">
                Calldata submitEncryptedPayable: {latestEdge.calldataPreview.slice(0, 66)}...
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
