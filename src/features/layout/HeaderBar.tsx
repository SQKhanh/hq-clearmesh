import { Command, Moon, ShieldAlert, Sun, Trash2 } from "lucide-react";
import type { BscChainSnapshot, DeskEntity, TabId, ThemeMode } from "../../domain/types";
import type { ClearingWorkspaceState } from "../../services/clearingSession";

interface HeaderBarProps {
  readonly activeTab: TabId;
  readonly onSelectTab: (tab: TabId) => void;
  readonly theme: ThemeMode;
  readonly onToggleTheme: () => void;
  readonly onOpenPalette: () => void;
  readonly onZeroizeRam: () => void;
  readonly onSelectDesk: (deskId: string) => void;
  readonly workspace: ClearingWorkspaceState;
  readonly chainSnapshot: BscChainSnapshot;
}

const TABS: readonly {
  readonly id: TabId;
  readonly label: string;
}[] = [
  {
    id: "vault",
    label: "cUSDT Shield Vault",
  },
  {
    id: "payables",
    label: "Encrypted Payables Desk",
  },
  {
    id: "netting",
    label: "FHE Netting & Private Position",
  },
  {
    id: "settlement",
    label: "Atomic Net Settlement",
  },
];

export function HeaderBar({
  activeTab,
  onSelectTab,
  theme,
  onToggleTheme,
  onOpenPalette,
  onZeroizeRam,
  onSelectDesk,
  workspace,
  chainSnapshot,
}: HeaderBarProps) {
  const activeDesk: DeskEntity | undefined = workspace.desks.find(
    (d) => d.id === workspace.activeDeskId,
  );

  return (
    <header
      className="no-print border-b"
      style={{
        backgroundColor: "var(--cm-surface)",
        borderColor: "var(--cm-border)",
      }}
    >
      <div className="mx-auto max-w-7xl px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div
              className="flex h-10 w-10 items-center justify-center rounded border font-bold"
              style={{
                backgroundColor: "var(--cm-accent)",
                borderColor: "var(--cm-accent)",
                color: "var(--cm-accent-ink)",
              }}
            >
              CM
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-2xl font-semibold tracking-tight">ClearMesh</h1>
                <span
                  className="rounded border px-2 py-0.5 text-xs font-medium tabular-num"
                  style={{
                    backgroundColor: "var(--cm-accent-soft)",
                    borderColor: "var(--cm-accent)",
                    color: "var(--cm-accent)",
                  }}
                >
                  Cycle #{workspace.cycleId} {workspace.cycleStatus}
                </span>
                <span
                  className="rounded border px-2 py-0.5 text-xs font-medium tabular-num"
                  style={{
                    backgroundColor:
                      chainSnapshot.status === "live" ? "var(--cm-ok-soft)" : "var(--cm-warn-soft)",
                    borderColor: "var(--cm-border)",
                    color: chainSnapshot.status === "live" ? "var(--cm-ok)" : "var(--cm-warn)",
                  }}
                >
                  {chainSnapshot.status === "live"
                    ? `BSC Testnet 97 · #${chainSnapshot.blockNumber ?? "—"}`
                    : chainSnapshot.status === "loading"
                      ? "BSC Testnet 97 · Syncing"
                      : "BSC Testnet 97 · Offline"}
                </span>
              </div>
              <p className="text-xs" style={{ color: "var(--cm-muted)" }}>
                Confidential Multilateral Netting for ERC-7984 cUSDT on BNB Smart Chain
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-2 text-xs" style={{ color: "var(--cm-muted)" }}>
              <span>Active Desk</span>
              <select
                aria-label="Active clearing desk"
                value={workspace.activeDeskId}
                onChange={(e) => onSelectDesk(e.target.value)}
                className="cm-input px-2.5 text-sm font-medium"
              >
                {workspace.desks.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.label}
                  </option>
                ))}
              </select>
            </label>

            <button
              type="button"
              onClick={onZeroizeRam}
              title="Wipe decrypted permits & transport keys from RAM"
              className="cm-btn-ghost inline-flex items-center gap-1.5 px-3 text-xs font-medium"
              style={{
                color: workspace.ramMaterialActive ? "var(--cm-err)" : "var(--cm-ink)",
              }}
            >
              {workspace.ramMaterialActive ? (
                <ShieldAlert className="h-4 w-4" />
              ) : (
                <Trash2 className="h-4 w-4" />
              )}
              <span>Zeroize RAM</span>
            </button>

            <button
              type="button"
              onClick={onOpenPalette}
              className="cm-btn-ghost inline-flex items-center gap-1.5 px-3 text-xs font-medium"
              aria-label="Open command palette"
            >
              <Command className="h-4 w-4" />
              <span>Cmd/Ctrl+K</span>
            </button>

            <button
              type="button"
              onClick={onToggleTheme}
              className="cm-btn-ghost inline-flex min-w-[44px] items-center justify-center px-2.5"
              aria-label={`Switch to ${theme === "light" ? "dark" : "light"} mode`}
            >
              {theme === "light" ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}
            </button>
          </div>
        </div>

        <nav className="mt-3 flex flex-wrap gap-2" aria-label="Clearinghouse sections">
          {TABS.map((tab) => {
            const active = tab.id === activeTab;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onSelectTab(tab.id)}
                className="min-h-[44px] rounded border px-3.5 py-2 text-sm font-medium"
                style={{
                  backgroundColor: active ? "var(--cm-accent)" : "var(--cm-surface)",
                  borderColor: active ? "var(--cm-accent)" : "var(--cm-border)",
                  color: active ? "var(--cm-accent-ink)" : "var(--cm-ink)",
                }}
              >
                {tab.label}
              </button>
            );
          })}
          {activeDesk && (
            <div
              className="ml-auto hidden items-center rounded border px-3 text-xs lg:flex"
              style={{
                backgroundColor: "var(--cm-surface-2)",
                borderColor: "var(--cm-border)",
                color: "var(--cm-muted)",
              }}
            >
              <span>Signer:&nbsp;</span>
              <span className="hash-code font-medium" style={{ color: "var(--cm-ink)" }}>
                {activeDesk.address.slice(0, 8)}...{activeDesk.address.slice(-4)}
              </span>
            </div>
          )}
        </nav>
      </div>
    </header>
  );
}
