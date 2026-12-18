import { useState } from "react";
import { ShieldAlert, ShieldCheck } from "lucide-react";
import { formatMicroUsdt, parseDecimalToMicroUsdt } from "../../domain/bigintMath";
import type { ClearingWorkspaceState } from "../../services/clearingSession";

interface WaterfallStressCardProps {
  readonly workspace: ClearingWorkspaceState;
  readonly onRunWaterfallStress: (shockLabel: string, shockAmount6: bigint) => void;
}

const SHOCK_PRESETS: readonly {
  readonly label: string;
  readonly shortName: string;
  readonly amount6: bigint;
}[] = [
  {
    label: "Tier-1 Contained (1,800 cUSDT)",
    shortName: "1,800 · Tier 1",
    amount6: 1_800_000_000n,
  },
  {
    label: "Tier-2 Buffer Absorbed (3,600 cUSDT)",
    shortName: "3,600 · Tier 2",
    amount6: 3_600_000_000n,
  },
  {
    label: "Tier-3 Default Fund (7,200 cUSDT)",
    shortName: "7,200 · Tier 3",
    amount6: 7_200_000_000n,
  },
  {
    label: "Tier-4 HB-11 Tail Breach (12,000 cUSDT)",
    shortName: "12,000 · Tier 4",
    amount6: 12_000_000_000n,
  },
];

export function WaterfallStressCard({
  workspace,
  onRunWaterfallStress,
}: WaterfallStressCardProps) {
  const [customShock, setCustomShock] = useState("7200");
  const [err, setErr] = useState<string | null>(null);
  const res = workspace.lastWaterfallStress;

  const runCustom = () => {
    setErr(null);
    try {
      const amt6 = parseDecimalToMicroUsdt(customShock);
      onRunWaterfallStress(`Custom FHE Shock (${customShock} cUSDT)`, amt6);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Invalid stress shock amount");
    }
  };

  return (
    <section className="cm-panel space-y-4 p-5 lg:col-span-6" data-testid="waterfall-stress-card">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-lg font-semibold">Stress-Test Default Waterfall</h3>
          <p className="cm-muted text-xs">
            Branchless 4-Tier FHE mitigation (T1 Margin / T2 Buffer / T3 Reserve / T4 HB-11 Cancel)
            with zero peer leaks.
          </p>
        </div>
        {res && (
          <span
            data-testid="waterfall-pvp-badge"
            className={
              `${res.pvpFinalityPreserved ? "cm-pill-ok" : "cm-pill-err"} ` +
              "inline-flex items-center gap-1 rounded border px-2.5 py-1 text-xs font-semibold"
            }
          >
            {res.pvpFinalityPreserved ? (
              <ShieldCheck className="h-3.5 w-3.5" />
            ) : (
              <ShieldAlert className="h-3.5 w-3.5" />
            )}
            <span>{res.pvpFinalityPreserved ? "PvP Preserved" : "Tier-4 HB-11 Cancel"}</span>
          </span>
        )}
      </div>

      <div className="flex flex-wrap gap-2">
        {SHOCK_PRESETS.map((preset) => (
          <button
            key={preset.shortName}
            type="button"
            onClick={() => onRunWaterfallStress(preset.label, preset.amount6)}
            className="cm-btn-ghost px-3 text-xs font-medium tabular-num"
          >
            {preset.shortName}
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-end gap-2">
        <label className="min-w-[160px] flex-1 text-xs font-medium">
          Synthetic Shortfall Shock (cUSDT)
          <input
            type="text"
            value={customShock}
            onChange={(e) => setCustomShock(e.target.value)}
            className="cm-input mt-1 w-full px-3 text-sm tabular-num"
            placeholder="7200"
          />
        </label>
        <button
          type="button"
          onClick={runCustom}
          data-testid="run-waterfall-stress-btn"
          className="cm-btn-primary px-4 text-xs font-medium"
        >
          Run Waterfall &amp; 1k Monte Carlo
        </button>
      </div>

      {err && <div className="cm-pill-err rounded border px-3 py-2 text-xs">{err}</div>}

      {res && (
        <div className="cm-subpanel space-y-2 p-4 text-xs tabular-num" data-testid="waterfall-result-box">
          <div className="flex justify-between font-semibold">
            <span>{res.shockLabel}</span>
            <span>{formatMicroUsdt(res.shockAmount6)} cUSDT</span>
          </div>
          <div className="flex justify-between">
            <span className="cm-muted">Tier 1 · Defaulter Initial Margin Drawn</span>
            <span
              className={res.tierBreakdownRevealed && workspace.singlePermitActive ? "font-medium" : "cm-muted hash-code"}
              data-testid="waterfall-tier1-drawn"
            >
              {res.tierBreakdownRevealed && workspace.singlePermitActive
                ? `${formatMicroUsdt(res.tier1Drawn6)} cUSDT`
                : "ACL_SEALED"}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="cm-muted">Tier 2 · Defaulter Excess Buffer Drawn</span>
            <span
              className={res.tierBreakdownRevealed && workspace.singlePermitActive ? "font-medium" : "cm-muted hash-code"}
              data-testid="waterfall-tier2-drawn"
            >
              {res.tierBreakdownRevealed && workspace.singlePermitActive
                ? `${formatMicroUsdt(res.tier2Drawn6)} cUSDT`
                : "ACL_SEALED"}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="cm-muted">Tier 3 · Mutualized Default Reserve Drawn</span>
            <span className="font-medium">{formatMicroUsdt(res.tier3Drawn6)} cUSDT</span>
          </div>
          <div className="cm-border flex justify-between border-t pt-2">
            <span className="cm-muted">Tier 4 · Uncovered Shortfall (HB-11 Refund)</span>
            <span className={res.uncoveredTier4_6 === 0n ? "cm-ok font-semibold" : "cm-err font-semibold"}>
              {formatMicroUsdt(res.uncoveredTier4_6)} cUSDT
            </span>
          </div>
          <div className="cm-border cm-muted flex flex-wrap justify-between gap-2 border-t pt-2">
            <span>
              Hot Path C ({res.monteCarloSummary.scenarioCount.toLocaleString("en-US")} scenarios,
              O(S) 64-bit CSR kernel)
            </span>
            <span className="font-semibold">
              PvP OK: {res.monteCarloSummary.pvpPreservedCount} · T4 Cancel:{" "}
              {res.monteCarloSummary.tier4CancelCount}
            </span>
          </div>
        </div>
      )}

      <p className="cm-muted text-xs" data-testid="waterfall-acl-note">
        Counterparty isolation invariant: simulation never unseals peer balances (Beta/Gamma/Delta
        remain ACL_SEALED unless individually authorized).
      </p>
    </section>
  );
}
