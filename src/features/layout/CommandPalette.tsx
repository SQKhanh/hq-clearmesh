import { useMemo, useState } from "react";
import { Search, X } from "lucide-react";
import type { TabId, ThemeMode } from "../../domain/types";

interface CommandItem {
  readonly id: string;
  readonly label: string;
  readonly hint: string;
  readonly run: () => void;
}

interface CommandPaletteProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly onSelectTab: (tab: TabId) => void;
  readonly onToggleTheme: () => void;
  readonly theme: ThemeMode;
  readonly onProbeRpc: () => void;
  readonly onCloseCycle: () => void;
  readonly onZeroizeRam: () => void;
  readonly onResetCycle: () => void;
}

export default function CommandPalette({
  open,
  onClose,
  onSelectTab,
  onToggleTheme,
  theme,
  onProbeRpc,
  onCloseCycle,
  onZeroizeRam,
  onResetCycle,
}: CommandPaletteProps) {
  const [query, setQuery] = useState("");

  const commands: readonly CommandItem[] = useMemo(
    () => [
      {
        id: "tab-vault",
        label: "Open cUSDT Shield Vault",
        hint: "BSC 97 contracts, Wrap/Unwrap, setOperator, EIP-712 decrypt",
        run: () => onSelectTab("vault"),
      },
      {
        id: "tab-payables",
        label: "Open Encrypted Payables Desk",
        hint: "Submit externalEuint64 payable, O(1) HCU budget, commitment graph",
        run: () => onSelectTab("payables"),
      },
      {
        id: "tab-netting",
        label: "Open FHE Netting & Private Position",
        hint: "Close cycle, private userDecrypt, ACL matrix, Capital Efficiency chart",
        run: () => onSelectTab("netting"),
      },
      {
        id: "tab-settlement",
        label: "Open Atomic Net Settlement",
        hint: "Settle net deficit, claim net surplus, export audit certificate",
        run: () => onSelectTab("settlement"),
      },
      {
        id: "act-probe",
        label: "Re-probe BSC Testnet 97 RPC",
        hint: "Verify live cUSDCMock & ConfidentialTokenWrappersRegistry",
        run: onProbeRpc,
      },
      {
        id: "act-close",
        label: "Close Current Clearing Cycle",
        hint: "Execute homomorphic FHE.ge + FHE.select multilateral netting",
        run: onCloseCycle,
      },
      {
        id: "act-zeroize",
        label: "Zeroize Ephemeral RAM Credentials",
        hint: "Overwrite transport keys & conceal revealed private balances",
        run: onZeroizeRam,
      },
      {
        id: "act-reset",
        label: "Start Fresh Clearing Cycle",
        hint: "Increment cycleId and reset settlement commitments",
        run: onResetCycle,
      },
      {
        id: "act-theme",
        label: `Switch to ${theme === "light" ? "Dark" : "Light"} Theme`,
        hint: "Toggle terminal surface palette",
        run: onToggleTheme,
      },
    ],
    [
      onCloseCycle,
      onProbeRpc,
      onResetCycle,
      onSelectTab,
      onToggleTheme,
      onZeroizeRam,
      theme,
    ],
  );

  if (!open) {
    return null;
  }

  const normalized = query.trim().toLowerCase();
  const filtered = normalized
    ? commands.filter(
        (c) =>
          c.label.toLowerCase().includes(normalized) ||
          c.hint.toLowerCase().includes(normalized),
      )
    : commands;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="ClearMesh Command Palette"
      className="fixed inset-0 z-50 flex items-start justify-center p-4 pt-20"
      style={{ backgroundColor: "rgba(15, 23, 42, 0.55)" }}
      onClick={onClose}
    >
      <div
        className="cm-panel w-full max-w-xl p-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 border-b pb-3" style={{ borderColor: "var(--cm-border)" }}>
          <Search className="h-4 w-4" style={{ color: "var(--cm-muted)" }} />
          <input
            type="text"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Type a command or tab name..."
            className="w-full bg-transparent text-sm focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close palette"
            className="cm-btn-ghost flex min-w-[44px] items-center justify-center px-2"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <ul className="mt-3 max-h-80 space-y-1 overflow-y-auto">
          {filtered.map((cmd) => (
            <li key={cmd.id}>
              <button
                type="button"
                onClick={() => {
                  cmd.run();
                  onClose();
                }}
                className="flex min-h-[44px] w-full flex-col items-start justify-center rounded px-3 py-2 text-left hover:opacity-90"
                style={{
                  backgroundColor: "var(--cm-surface-2)",
                }}
              >
                <span className="text-sm font-medium">{cmd.label}</span>
                <span className="text-xs" style={{ color: "var(--cm-muted)" }}>
                  {cmd.hint}
                </span>
              </button>
            </li>
          ))}
          {filtered.length === 0 && (
            <li className="py-6 text-center text-sm" style={{ color: "var(--cm-muted)" }}>
              No matching command
            </li>
          )}
        </ul>
      </div>
    </div>
  );
}
