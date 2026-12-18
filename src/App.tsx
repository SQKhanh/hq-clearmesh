import { Suspense, lazy } from "react";
import { HeaderBar } from "./features/layout/HeaderBar";
import { useClearMeshController } from "./features/shared/useClearMeshController";
import ShieldVaultTab from "./features/vault/ShieldVaultTab";

const PayablesDeskTab = lazy(() => import("./features/payables/PayablesDeskTab"));
const NettingPositionTab = lazy(() => import("./features/netting/NettingPositionTab"));
const AtomicSettlementTab = lazy(() => import("./features/settlement/AtomicSettlementTab"));
const CommandPalette = lazy(() => import("./features/layout/CommandPalette"));

function TabFallback() {
  return (
    <div className="cm-panel p-6 text-sm" style={{ color: "var(--cm-muted)" }}>
      Loading clearing module...
    </div>
  );
}

export default function App() {
  const ctrl = useClearMeshController();

  return (
    <div className="min-h-screen">
      <HeaderBar
        activeTab={ctrl.activeTab}
        onSelectTab={ctrl.setActiveTab}
        theme={ctrl.theme}
        onToggleTheme={ctrl.toggleTheme}
        onOpenPalette={() => ctrl.setPaletteOpen(true)}
        onZeroizeRam={() => ctrl.runSessionMutation((s) => s.zeroizeRam())}
        onSelectDesk={(id) => ctrl.runSessionMutation((s) => s.selectActiveDesk(id))}
        workspace={ctrl.workspace}
        chainSnapshot={ctrl.chainSnapshot}
      />

      <main className="mx-auto max-w-7xl space-y-4 px-4 py-5">
        <div
          className="no-print flex flex-wrap items-center justify-between gap-2 rounded border px-3.5 py-2 text-xs"
          style={{
            backgroundColor: "var(--cm-surface)",
            borderColor: "var(--cm-border)",
          }}
        >
          <span data-testid="status-banner">{ctrl.workspace.lastActionMessage}</span>
          <span className="tabular-num" style={{ color: "var(--cm-muted)" }}>
            Zeroizes: {ctrl.workspace.zeroizeCount} · Per-Payable HCU:{" "}
            {ctrl.workspace.hcuBudget.perPayableHcu.toLocaleString("en-US")}
          </span>
        </div>

        {ctrl.actionError && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-2 rounded border px-4 py-3 text-sm"
            style={{
              backgroundColor: "var(--cm-err-soft)",
              borderColor: "var(--cm-err)",
              color: "var(--cm-err)",
            }}
          >
            <span>{ctrl.actionError}</span>
            <button
              type="button"
              onClick={ctrl.clearError}
              className="cm-btn-ghost px-3 text-xs font-medium"
            >
              Dismiss
            </button>
          </div>
        )}

        {ctrl.activeTab === "vault" && (
          <ShieldVaultTab
            workspace={ctrl.workspace}
            chainSnapshot={ctrl.chainSnapshot}
            sdkStatus={ctrl.sdkStatus}
            nowSec={ctrl.nowSec}
            isProbingRpc={ctrl.isProbingRpc}
            isBootingSdk={ctrl.isBootingSdk}
            onProbeRpc={() => void ctrl.refreshBscRpc()}
            onInitSdk={(reqWallet) => void ctrl.initializeZamaSdk(reqWallet)}
            onWrap={(amt18) => ctrl.runSessionMutation((s) => s.wrapUnderlyingToCUsdt(amt18))}
            onUnwrap={(amt6) => ctrl.runSessionMutation((s) => s.unwrapCUsdtToUnderlying(amt6))}
            onSetOperatorTtl={(ttl) => ctrl.runSessionMutation((s) => s.setOperatorTtl(ttl))}
            onRevealVault={() => ctrl.runSessionMutation((s) => s.revealVaultBalance())}
            onZeroizeRam={() => ctrl.runSessionMutation((s) => s.zeroizeRam())}
          />
        )}

        {ctrl.activeTab === "payables" && (
          <Suspense fallback={<TabFallback />}>
            <PayablesDeskTab
              workspace={ctrl.workspace}
              onSubmitPayable={(creditorId, amt6) =>
                ctrl.runSessionMutation((s) => s.submitPayable(creditorId, amt6))
              }
            />
          </Suspense>
        )}

        {ctrl.activeTab === "netting" && (
          <Suspense fallback={<TabFallback />}>
            <NettingPositionTab
              workspace={ctrl.workspace}
              theme={ctrl.theme}
              onCloseCycle={() => ctrl.runSessionMutation((s) => s.closeCycle())}
              onDecryptActivePosition={() =>
                ctrl.runSessionMutation((s) => s.decryptActiveDeskNetPosition())
              }
            />
          </Suspense>
        )}

        {ctrl.activeTab === "settlement" && (
          <Suspense fallback={<TabFallback />}>
            <AtomicSettlementTab
              workspace={ctrl.workspace}
              onSettleActiveDesk={() =>
                ctrl.runSessionMutation((s) => s.settleOrClaimForActiveDesk())
              }
              onSettleEntireCycle={() => ctrl.runSessionMutation((s) => s.settleEntireCycle())}
              onResetCycle={() => ctrl.runSessionMutation((s) => s.resetCycle())}
              buildCertificate={ctrl.buildCertificate}
            />
          </Suspense>
        )}
      </main>

      {ctrl.paletteOpen && (
        <Suspense fallback={null}>
          <CommandPalette
            open={ctrl.paletteOpen}
            onClose={() => ctrl.setPaletteOpen(false)}
            onSelectTab={ctrl.setActiveTab}
            onToggleTheme={ctrl.toggleTheme}
            theme={ctrl.theme}
            onProbeRpc={() => void ctrl.refreshBscRpc()}
            onCloseCycle={() => ctrl.runSessionMutation((s) => s.closeCycle())}
            onZeroizeRam={() => ctrl.runSessionMutation((s) => s.zeroizeRam())}
            onResetCycle={() => ctrl.runSessionMutation((s) => s.resetCycle())}
          />
        </Suspense>
      )}
    </div>
  );
}
