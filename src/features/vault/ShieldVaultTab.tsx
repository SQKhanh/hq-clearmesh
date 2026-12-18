import { useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import type { ZamaSdkRuntimeStatus } from "../../adapters/zamaSdkClient";
import {
  SCALE_18_TO_6,
  formatMicroUsdt,
  parseDecimalToMicroUsdt,
  validateOperatorExpiry,
} from "../../domain/bigintMath";
import type { BscChainSnapshot } from "../../domain/types";
import type { ClearingWorkspaceState } from "../../services/clearingSession";
import { BscNetworkPanel } from "./BscNetworkPanel";
import { MarginEscrowCard } from "./MarginEscrowCard";

interface ShieldVaultTabProps {
  readonly workspace: ClearingWorkspaceState;
  readonly chainSnapshot: BscChainSnapshot;
  readonly sdkStatus: ZamaSdkRuntimeStatus;
  readonly nowSec: number;
  readonly isProbingRpc: boolean;
  readonly isBootingSdk: boolean;
  readonly onProbeRpc: () => void;
  readonly onProbeCustomContract: (address: string) => void;
  readonly onInitSdk: (requestWallet: boolean) => void;
  readonly onWrap: (amount18: bigint) => void;
  readonly onUnwrap: (amount6: bigint) => void;
  readonly onSetOperatorTtl: (ttlSeconds: number) => void;
  readonly onUnlockSession: () => void;
  readonly onPostMargin: (amount6: bigint, asExcessBuffer: boolean) => void;
  readonly onFundDefaultReserve: (amount6: bigint) => void;
  readonly onZeroizeRam: () => void;
}

export default function ShieldVaultTab({
  workspace,
  chainSnapshot,
  sdkStatus,
  nowSec,
  isProbingRpc,
  isBootingSdk,
  onProbeRpc,
  onProbeCustomContract,
  onInitSdk,
  onWrap,
  onUnwrap,
  onSetOperatorTtl,
  onUnlockSession,
  onPostMargin,
  onFundDefaultReserve,
  onZeroizeRam,
}: ShieldVaultTabProps) {
  const [amountInput, setAmountInput] = useState("1000");
  const [inputErr, setInputErr] = useState<string | null>(null);

  const activeDesk = workspace.desks.find((d) => d.id === workspace.activeDeskId)!;
  const opCheck = validateOperatorExpiry(nowSec, workspace.operatorUntilSec);

  const handleWrap = () => {
    setInputErr(null);
    try {
      const micro6 = parseDecimalToMicroUsdt(amountInput);
      onWrap(micro6 * SCALE_18_TO_6);
    } catch (err) {
      setInputErr(err instanceof Error ? err.message : "Invalid wrap amount");
    }
  };

  const handleUnwrap = () => {
    setInputErr(null);
    try {
      const micro6 = parseDecimalToMicroUsdt(amountInput);
      onUnwrap(micro6);
    } catch (err) {
      setInputErr(err instanceof Error ? err.message : "Invalid unwrap amount");
    }
  };

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <div className="cm-panel p-4">
          <div className="cm-muted text-xs font-medium">BEP-20 USDT Balance (18 dec)</div>
          <div className="mt-1 text-xl font-semibold tabular-num">
            {formatMicroUsdt(activeDesk.underlyingBalance18 / SCALE_18_TO_6)} USDT
          </div>
        </div>

        <div className="cm-panel p-4">
          <div className="cm-muted text-xs font-medium">ERC-7984 cUSDT (6 dec, Private)</div>
          <div className="mt-1 text-xl font-semibold tabular-num" data-testid="vault-cusdt-balance">
            {workspace.vaultRevealed
              ? `${formatMicroUsdt(activeDesk.wrappedBalance6)} cUSDT`
              : "******** cUSDT"}
          </div>
        </div>

        <div className="cm-panel p-4">
          <div className="cm-muted text-xs font-medium">Clearinghouse Operator Grant</div>
          <div className={`${opCheck.valid ? "cm-ok" : "cm-err"} mt-1 text-xl font-semibold tabular-num`}>
            {opCheck.valid ? `Active (${Math.ceil(opCheck.ttlSeconds / 60)}m)` : "Revoked / Expired"}
          </div>
        </div>

        <div className="cm-panel p-4">
          <div className="cm-muted text-xs font-medium">RAM Credential Custody</div>
          <div className="mt-1 text-xl font-semibold tabular-num">
            {workspace.ramMaterialActive ? "Active in RAM" : "Zeroized (0 bytes)"}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <section className="cm-panel space-y-5 p-5 lg:col-span-7">
          <div>
            <h2 className="text-xl font-semibold">BEP-20 / ERC-7984 Shield Vault</h2>
            <p className="cm-muted mt-1 text-sm">
              Convert 18-decimal BEP-20 USDT into 6-decimal ERC-7984 cUSDT (rate 10^12) to stay
              strictly within FHEVM euint64 bounds.
            </p>
          </div>

          <div className="space-y-3">
            <label className="block text-sm font-medium">
              Amount (USDT / cUSDT, up to 6 decimals)
              <input
                type="text"
                value={amountInput}
                onChange={(e) => setAmountInput(e.target.value)}
                className="cm-input mt-1.5 w-full px-3 text-base tabular-num"
                placeholder="1000.00"
              />
            </label>
            {inputErr && (
              <div className="cm-pill-err rounded border px-3 py-2 text-sm">{inputErr}</div>
            )}
            <div className="flex flex-wrap gap-3">
              <button type="button" onClick={handleWrap} className="cm-btn-primary px-4 text-sm font-medium">
                Shield / Wrap to cUSDT
              </button>
              <button type="button" onClick={handleUnwrap} className="cm-btn-ghost px-4 text-sm font-medium">
                Unshield / Unwrap to USDT
              </button>
              <button
                type="button"
                onClick={workspace.vaultRevealed ? onZeroizeRam : onUnlockSession}
                className="cm-btn-ghost inline-flex items-center gap-2 px-4 text-sm font-medium"
              >
                {workspace.vaultRevealed ? (
                  <EyeOff className="h-4 w-4" />
                ) : (
                  <Eye className="h-4 w-4" />
                )}
                <span>
                  {workspace.vaultRevealed
                    ? "Hide & Zeroize RAM"
                    : sdkStatus.mode === "wallet-eip1193"
                      ? "EIP-712 KMS userDecrypt (1 Permit)"
                      : "Unlock Desk Session (1 Permit)"}
                </span>
              </button>
            </div>
            {sdkStatus.mode !== "wallet-eip1193" && (
              <p className="cm-muted text-xs">
                1-Permit Local Session Decrypt unlocks Vault, Margin, Owned Edges &amp; Position
                (Connect Wallet EIP-1193 for Onchain KMS EIP-712).
              </p>
            )}
          </div>

          <div className="cm-border border-t pt-4">
            <h3 className="text-sm font-semibold">
              Short-Expiry ERC-7984 setOperator (Max 24h TTL Cap)
            </h3>
            <p className="cm-muted mt-1 text-xs">
              Perpetual operator approvals are rejected on-chain. Grant only a bounded clearing window.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => onSetOperatorTtl(900)}
                className="cm-btn-ghost px-3 text-xs font-medium"
              >
                Grant 15m Window
              </button>
              <button
                type="button"
                onClick={() => onSetOperatorTtl(3600)}
                className="cm-btn-ghost px-3 text-xs font-medium"
              >
                Grant 1h Window
              </button>
              <button
                type="button"
                onClick={() => onSetOperatorTtl(86400)}
                className="cm-btn-ghost px-3 text-xs font-medium"
              >
                Grant 24h (Max)
              </button>
              <button
                type="button"
                onClick={() => onSetOperatorTtl(0)}
                className="cm-btn-ghost cm-err px-3 text-xs font-medium"
              >
                Revoke Operator
              </button>
            </div>
          </div>
        </section>

        <BscNetworkPanel
          chainSnapshot={chainSnapshot}
          sdkStatus={sdkStatus}
          isProbingRpc={isProbingRpc}
          isBootingSdk={isBootingSdk}
          onProbeRpc={onProbeRpc}
          onProbeCustomContract={onProbeCustomContract}
          onInitSdk={onInitSdk}
        />
      </div>

      <MarginEscrowCard
        workspace={workspace}
        nowSec={nowSec}
        onPostMargin={onPostMargin}
        onFundDefaultReserve={onFundDefaultReserve}
      />
    </div>
  );
}
