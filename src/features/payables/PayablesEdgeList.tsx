import type { EdgeDisclosureView } from "../../domain/confidentialView";
import type { EncryptedPayableCommitment } from "../../domain/types";

interface PayablesEdgeListProps {
  readonly commitments: readonly EncryptedPayableCommitment[];
  readonly edgeViews: readonly EdgeDisclosureView[];
}

function provenanceShortLabel(source: EncryptedPayableCommitment["proofSource"]): string {
  if (source === "Live @zama-fhe/sdk TFHE Worker") {
    return "Live TFHE Worker";
  }
  if (source === "Cycle Preset Ciphertext") {
    return "SEALED (Preset)";
  }
  return "Local Fallback";
}

export function PayablesEdgeList({ commitments, edgeViews }: PayablesEdgeListProps) {
  return (
    <>
      <div className="space-y-2.5 sm:hidden" data-testid="mobile-edge-cards">
        {commitments.map((edge, idx) => {
          const view = edgeViews[idx];
          const unlocked = view?.accessStatus === "PARTY_UNLOCKED";
          return (
            <article
              key={edge.id}
              data-testid={`mobile-edge-card-${edge.index}`}
              className="cm-subpanel space-y-1.5 p-3 text-xs tabular-num"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold">
                  #{edge.index + 1} {edge.debtorLabel.split(" ")[1]} -&gt;{" "}
                  {edge.creditorLabel.split(" ")[1]}
                </span>
                <span>{edge.hcuCost.toLocaleString("en-US")} HCU</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="cm-muted">Handle</span>
                <span className="hash-code">
                  {edge.ciphertextHandle.slice(0, 10)}...{edge.ciphertextHandle.slice(-6)}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="cm-muted">My Amount</span>
                <span className={unlocked ? "cm-ok font-semibold" : "cm-muted hash-code"}>
                  {view?.amountDisplay ?? "ACL_SEALED"}
                </span>
              </div>
              <div className="cm-muted flex items-center justify-between gap-2">
                <span>{provenanceShortLabel(edge.proofSource)}</span>
                <span>
                  {edge.inputProofBytes}B · {edge.encryptionMs}ms
                </span>
              </div>
            </article>
          );
        })}
      </div>

      <div className="hidden overflow-x-auto sm:block">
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
            {commitments.map((edge, idx) => {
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
                    <div className="font-medium">{provenanceShortLabel(edge.proofSource)}</div>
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
    </>
  );
}
