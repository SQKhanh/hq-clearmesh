import { useState } from "react";
import { ShieldCheck, ShieldOff } from "lucide-react";
import { formatMicroUsdt, parseDecimalToMicroUsdt, validateOperatorExpiry } from "../../domain/bigintMath";
import type { ClearingWorkspaceState } from "../../services/clearingSession";

interface MarginEscrowCardProps {
  readonly workspace: ClearingWorkspaceState;
  readonly nowSec: number;
  readonly onPostMargin: (amount6: bigint, asExcessBuffer: boolean) => void;
  readonly onFundDefaultReserve: (amount6: bigint) => void;
}

function formatArmedClock(unixSec: number): string {
  const dt = new Date(unixSec * 1000);
  const hh = String(dt.getHours()).padStart(2, "0");
  const mm = String(dt.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

export function MarginEscrowCard({
  workspace,
  nowSec,
  onPostMargin,
  onFundDefaultReserve,
}: MarginEscrowCardProps) {
  const [marginInput, setMarginInput] = useState("500");
  const [err, setErr] = useState<string | null>(null);

  const activeDesk = workspace.desks.find((d) => d.id === workspace.activeDeskId)!;
  const permitOpen = workspace.singlePermitActive || workspace.vaultRevealed;
  const opCheck = validateOperatorExpiry(nowSec, workspace.operatorUntilSec);

  const parseInput = (): bigint | null => {
    setErr(null);
    try {
      return parseDecimalToMicroUsdt(marginInput);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Invalid margin amount");
      return null;
    }
  };

  return (
    <section className="cm-panel space-y-4 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-xl font-semibold">
            Confidential Margin Collateral &amp; Operator Pre-Flight
          </h2>
          <p className="cm-muted text-xs">
            4-Tier FHE Default Waterfall escrow remains encrypted in RAM until this desk&apos;s
            permit is unlocked.
          </p>
        </div>
        <span
          data-testid="operator-preflight-badge"
          className={
            `${opCheck.valid ? "cm-pill-ok" : "cm-pill-err"} ` +
            "inline-flex items-center gap-1.5 rounded border px-3 py-1.5 text-xs font-semibold tabular-num"
          }
        >
          {opCheck.valid ? (
            <ShieldCheck className="h-4 w-4" />
          ) : (
            <ShieldOff className="h-4 w-4" />
          )}
          <span>
            {opCheck.valid
              ? `Operator Armed until ${formatArmedClock(workspace.operatorUntilSec)}`
              : "Expired — Re-arm Before Settlement"}
          </span>
        </span>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4 tabular-num">
        <div className="cm-subpanel p-3.5">
          <div className="cm-muted text-xs">Tier-1 Initial Margin</div>
          <div className="mt-1 text-base font-semibold" data-testid="margin-tier1-val">
            {permitOpen ? `${formatMicroUsdt(activeDesk.initialMargin6)} cUSDT` : "******** cUSDT"}
          </div>
        </div>
        <div className="cm-subpanel p-3.5">
          <div className="cm-muted text-xs">Tier-2 Excess Buffer</div>
          <div className="mt-1 text-base font-semibold" data-testid="margin-tier2-val">
            {permitOpen ? `${formatMicroUsdt(activeDesk.excessBuffer6)} cUSDT` : "******** cUSDT"}
          </div>
        </div>
        <div className="cm-subpanel p-3.5">
          <div className="cm-muted text-xs">My Default Contrib</div>
          <div className="mt-1 text-base font-semibold">
            {permitOpen ? `${formatMicroUsdt(activeDesk.defaultContrib6)} cUSDT` : "******** cUSDT"}
          </div>
        </div>
        <div className="cm-subpanel p-3.5">
          <div className="cm-muted text-xs">Pool Mutualized Reserve</div>
          <div className="cm-accent mt-1 text-base font-semibold">
            {formatMicroUsdt(workspace.defaultFund6)} cUSDT
          </div>
        </div>
      </div>

      {err && <div className="cm-pill-err rounded border px-3 py-2 text-xs">{err}</div>}

      <div className="flex flex-wrap items-end gap-3">
        <label className="min-w-[180px] flex-1 text-xs font-medium">
          Collateral / Reserve Deposit (cUSDT)
          <input
            type="text"
            value={marginInput}
            onChange={(e) => setMarginInput(e.target.value)}
            className="cm-input mt-1 w-full px-3 text-sm tabular-num"
            placeholder="500.00"
          />
        </label>
        <button
          type="button"
          onClick={() => {
            const amt6 = parseInput();
            if (amt6 !== null) {
              onPostMargin(amt6, false);
            }
          }}
          className="cm-btn-primary px-3.5 text-xs font-medium"
        >
          Post Tier-1 Margin
        </button>
        <button
          type="button"
          onClick={() => {
            const amt6 = parseInput();
            if (amt6 !== null) {
              onPostMargin(amt6, true);
            }
          }}
          className="cm-btn-ghost px-3.5 text-xs font-medium"
        >
          Post Tier-2 Buffer
        </button>
        <button
          type="button"
          onClick={() => {
            const amt6 = parseInput();
            if (amt6 !== null) {
              onFundDefaultReserve(amt6);
            }
          }}
          className="cm-btn-ghost px-3.5 text-xs font-medium"
        >
          Fund Tier-3 Reserve
        </button>
      </div>
    </section>
  );
}
