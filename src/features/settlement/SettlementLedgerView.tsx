import type { SettlementDeskView } from "../../domain/confidentialView";

interface SettlementLedgerViewProps {
  readonly deskViews: readonly SettlementDeskView[];
}

function legVerifyTone(row: SettlementDeskView): string {
  if (!row.revealed) {
    return "cm-muted hash-code";
  }
  if (row.legVerifyDisplay === "SILENT-0 DEFAULT") {
    return "cm-err font-semibold";
  }
  if (row.legVerifyDisplay === "VERIFIED (paid == due)") {
    return "cm-ok font-semibold";
  }
  return "cm-muted";
}

export function SettlementLedgerView({ deskViews }: SettlementLedgerViewProps) {
  return (
    <>
      <div className="space-y-2.5 sm:hidden" data-testid="mobile-settlement-cards">
        {deskViews.map((row) => (
          <article
            key={row.address}
            data-testid={`mobile-settlement-card-${row.deskId}`}
            className="cm-subpanel space-y-1.5 p-3 text-xs"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold">{row.label}</span>
              <span className={row.settled ? "cm-ok font-semibold" : "cm-muted font-medium"}>
                {row.settled ? "SETTLED" : "PENDING"}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="cm-muted">Role</span>
              <span className={row.revealed ? "font-medium" : "cm-muted hash-code"}>
                {row.roleLabel}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2 tabular-num">
              <span className="cm-muted">Net Transfer</span>
              <span className={row.revealed ? "font-medium" : "cm-muted hash-code"}>
                {row.transferDisplay}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="cm-muted">ERC-7984 Leg</span>
              <span className={legVerifyTone(row)}>{row.legVerifyDisplay}</span>
            </div>
          </article>
        ))}
      </div>

      <div className="hidden overflow-x-auto sm:block">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="cm-thead-row">
              <th className="py-2 pr-3 font-medium">Desk</th>
              <th className="py-2 pr-3 font-medium">Role</th>
              <th className="py-2 pr-3 text-right font-medium">Net Transfer</th>
              <th className="py-2 pr-3 font-medium">ERC-7984 Leg Verify</th>
              <th className="py-2 text-right font-medium">Status</th>
            </tr>
          </thead>
          <tbody>
            {deskViews.map((row) => (
              <tr key={row.address} className="cm-border border-b">
                <td className="py-2.5 pr-3 font-medium">{row.label}</td>
                <td className="py-2.5 pr-3">
                  <span className={row.revealed ? "" : "cm-muted hash-code"}>{row.roleLabel}</span>
                </td>
                <td className="py-2.5 pr-3 text-right tabular-num">
                  <span className={row.revealed ? "" : "cm-muted hash-code"}>
                    {row.transferDisplay}
                  </span>
                </td>
                <td className="py-2.5 pr-3" data-testid={`leg-verify-${row.deskId}`}>
                  <span className={legVerifyTone(row)}>{row.legVerifyDisplay}</span>
                </td>
                <td className="py-2.5 text-right font-medium">
                  <span className={row.settled ? "cm-ok" : "cm-muted"}>
                    {row.settled ? "SETTLED" : "PENDING"}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
