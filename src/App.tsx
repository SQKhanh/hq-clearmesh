import { Suspense, lazy } from "react";
import { HeaderBar } from "./features/layout/HeaderBar";
import { useClearMeshController } from "./features/shared/useClearMeshController";
import ShieldVaultTab from "./features/vault/ShieldVaultTab";

const PayablesDeskTab = lazy(() => import("./features/payables/PayablesDeskTab"));
const NettingPositionTab = lazy(() => import("./features/netting/NettingPositionTab"));
const AtomicSettlementTab = lazy(() => import("./features/settlement/AtomicSettlementTab"));
const CommandPalette = lazy(() => import("./features/layout/CommandPalette"));

function TabFallback() {
  return <div className="cm-panel cm-muted p-6 text-sm">Loading clearing module...</div>;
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
        onUnlockSession={() => void ctrl.unlockSessionWithPermit()}
        onZeroizeRam={() => ctrl.runSessionMutation((s) => s.zeroizeRam())}
        onSelectDesk={(id) => ctrl.runSessionMutation((s) => s.selectActiveDesk(id))}
        workspace={ctrl.workspace}
        chainSnapshot={ctrl.chainSnapshot}
        sdkMode={ctrl.sdkStatus.mode}
      />

      <main className="mx-auto max-w-7xl space-y-4 px-4 py-5">
        <div className="cm-panel no-print flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 text-xs">
          <span data-testid="status-banner">{ctrl.workspace.lastActionMessage}</span>
          <span className="cm-muted tabular-num">
            Zeroizes: {ctrl.workspace.zeroizeCount} · Per-Payable HCU:{" "}
            {ctrl.workspace.hcuBudget.perPayableHcu.toLocaleString("en-US")}
          </span>
        </div>

        {ctrl.actionError && (
          <div
            role="alert"
            className="cm-pill-err flex flex-wrap items-center justify-between gap-2 rounded border px-4 py-3 text-sm"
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
            onProbeCustomContract={(addr) => void ctrl.probeCustomContract(addr)}
            onInitSdk={(reqWallet) => void ctrl.initializeZamaSdk(reqWallet)}
            onWrap={(amt18) => ctrl.runSessionMutation((s) => s.wrapUnderlyingToCUsdt(amt18))}
            onUnwrap={(amt6) => ctrl.runSessionMutation((s) => s.unwrapCUsdtToUnderlying(amt6))}
            onSetOperatorTtl={(ttl) => ctrl.runSessionMutation((s) => s.setOperatorTtl(ttl))}
            onUnlockSession={() => void ctrl.unlockSessionWithPermit()}
            onPostMargin={(amt6, isExcess) =>
              ctrl.runSessionMutation((s) => s.postDeskMargin(amt6, isExcess))
            }
            onFundDefaultReserve={(amt6) =>
              ctrl.runSessionMutation((s) => s.fundMutualDefaultReserve(amt6))
            }
            onZeroizeRam={() => ctrl.runSessionMutation((s) => s.zeroizeRam())}
          />
        )}

        {ctrl.activeTab === "payables" && (
          <Suspense fallback={<TabFallback />}>
            <PayablesDeskTab
              workspace={ctrl.workspace}
              isEncrypting={ctrl.isEncryptingPayable}
              onSubmitPayable={(creditorId, amt6) => void ctrl.submitPayableEncrypted(creditorId, amt6)}
            />
          </Suspense>
        )}

        {ctrl.activeTab === "netting" && (
          <Suspense fallback={<TabFallback />}>
            <NettingPositionTab
              workspace={ctrl.workspace}
              sdkStatus={ctrl.sdkStatus}
              theme={ctrl.theme}
              onCloseCycle={() => ctrl.runSessionMutation((s) => s.closeCycle())}
              onDecryptActivePosition={() => void ctrl.decryptNetWithDecryptMode()}
            />
          </Suspense>
        )}

        {ctrl.activeTab === "settlement" && (
          <Suspense fallback={<TabFallback />}>
            <AtomicSettlementTab
              workspace={ctrl.workspace}
              chainSnapshot={ctrl.chainSnapshot}
              onSettleActiveDesk={() =>
                ctrl.runSessionMutation((s) => s.settleOrClaimForActiveDesk())
              }
              onSettleEntireCycle={() => ctrl.runSessionMutation((s) => s.settleEntireCycle())}
              onResetCycle={() => ctrl.runSessionMutation((s) => s.resetCycle())}
              onRunWaterfallStress={(label, shock6) =>
                ctrl.runSessionMutation((s) => s.simulateDefaultWaterfallStress(label, shock6))
              }
              onGrantAuditor={(edgeIdx, auditor) =>
                ctrl.runSessionMutation((s) => s.grantAuditorEdgeDisclosure(edgeIdx, auditor))
              }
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
