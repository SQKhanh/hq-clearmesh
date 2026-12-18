import { Command, KeyRound, Moon, ShieldAlert, Sun, Trash2 } from "lucide-react";
import type { ZamaSdkRuntimeStatus } from "../../adapters/zamaSdkClient";
import type { BscChainSnapshot, DeskEntity, TabId, ThemeMode } from "../../domain/types";
import type { ClearingWorkspaceState } from "../../services/clearingSession";

interface HeaderBarProps {
  readonly activeTab: TabId;
  readonly onSelectTab: (tab: TabId) => void;
  readonly theme: ThemeMode;
  readonly onToggleTheme: () => void;
  readonly onOpenPalette: () => void;
  readonly onUnlockSession: () => void;
  readonly onZeroizeRam: () => void;
  readonly onSelectDesk: (deskId: string) => void;
  readonly workspace: ClearingWorkspaceState;
  readonly chainSnapshot: BscChainSnapshot;
  readonly sdkMode: ZamaSdkRuntimeStatus["mode"];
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
  onUnlockSession,
  onZeroizeRam,
  onSelectDesk,
  workspace,
  chainSnapshot,
  sdkMode,
}: HeaderBarProps) {
  const activeDesk: DeskEntity | undefined = workspace.desks.find(
    (d) => d.id === workspace.activeDeskId,
  );

  const chainPillClass = chainSnapshot.status === "live"
    ? "cm-pill-ok"
    : chainSnapshot.status === "error"
      ? "cm-pill-err"
      : "cm-pill-warn";

  const chainLabel = chainSnapshot.status === "live"
    ? `BSC Testnet 97 · #${chainSnapshot.blockNumber ?? "—"}`
    : chainSnapshot.status === "error"
      ? `Chain Mismatch (${chainSnapshot.chainId} != 97)`
      : chainSnapshot.status === "loading"
        ? "BSC Testnet 97 · Syncing"
        : "BSC Testnet 97 · Offline";

  return (
    <header className="cm-header no-print border-b">
      <div className="mx-auto max-w-7xl px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="cm-logo flex h-10 w-10 items-center justify-center rounded border font-bold">
              CM
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-2xl font-semibold tracking-tight">ClearMesh</h1>
                <span
                  className={`${
                    workspace.cycleStatus === "CANCELLED" ? "cm-pill-err" : "cm-pill-accent"
                  } rounded border px-2 py-0.5 text-xs font-medium tabular-num`}
                >
                  Cycle #{workspace.cycleId} {workspace.cycleStatus}
                </span>
                <span className={`${chainPillClass} rounded border px-2 py-0.5 text-xs font-medium tabular-num`}>
                  {chainLabel}
                </span>
              </div>
              <p className="cm-muted text-xs">
                Confidential Multilateral Netting for ERC-7984 cUSDT on BNB Smart Chain
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="cm-muted flex items-center gap-2 text-xs">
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
              onClick={onUnlockSession}
              data-testid="unlock-session-permit-btn"
              title={
                sdkMode === "wallet-eip1193"
                  ? "Sign 1 EIP-712 KMS permit to unlock Vault, Margin, Edges & Position in RAM"
                  : "Provision 1 local RAM session permit (peers stay ACL_SEALED)"
              }
              className={
                `${workspace.singlePermitActive ? "cm-pill-ok border" : "cm-btn-primary"} ` +
                "inline-flex min-h-[44px] items-center gap-1.5 rounded px-3 text-xs font-medium"
              }
            >
              <KeyRound className="h-4 w-4" />
              <span>
                {workspace.singlePermitActive
                  ? "Session Unlocked (O(1))"
                  : "Unlock Desk Session (1 Permit)"}
              </span>
            </button>

            <button
              type="button"
              onClick={onZeroizeRam}
              title="Wipe decrypted permits & transport keys from RAM"
              className={`${workspace.ramMaterialActive ? "cm-err" : "cm-ink"} cm-btn-ghost inline-flex items-center gap-1.5 px-3 text-xs font-medium`}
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
                className={`${active ? "cm-tab-active" : "cm-tab-idle"} min-h-[44px] rounded border px-3.5 py-2 text-sm font-medium`}
              >
                {tab.label}
              </button>
            );
          })}
          {activeDesk && (
            <div className="cm-subpanel cm-muted ml-auto hidden items-center px-3 text-xs lg:flex">
              <span>Signer:&nbsp;</span>
              <span className="hash-code cm-ink font-medium">
                {activeDesk.address.slice(0, 8)}...{activeDesk.address.slice(-4)}
              </span>
            </div>
          )}
        </nav>
      </div>
    </header>
  );
}
