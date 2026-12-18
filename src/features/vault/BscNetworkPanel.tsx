import { CheckCircle2, ExternalLink, RefreshCw, ShieldCheck } from "lucide-react";
import { bscScanAddressUrl } from "../../adapters/clearinghouseAbi";
import type { ZamaSdkRuntimeStatus } from "../../adapters/zamaSdkClient";
import type { BscChainSnapshot } from "../../domain/types";

interface BscNetworkPanelProps {
  readonly chainSnapshot: BscChainSnapshot;
  readonly sdkStatus: ZamaSdkRuntimeStatus;
  readonly isProbingRpc: boolean;
  readonly isBootingSdk: boolean;
  readonly onProbeRpc: () => void;
  readonly onInitSdk: (requestWallet: boolean) => void;
}

export function BscNetworkPanel({
  chainSnapshot,
  sdkStatus,
  isProbingRpc,
  isBootingSdk,
  onProbeRpc,
  onInitSdk,
}: BscNetworkPanelProps) {
  return (
    <section className="cm-panel space-y-4 p-5 lg:col-span-5">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2 className="text-xl font-semibold">BSC Testnet 97 &amp; Zama SDK</h2>
          <p className="text-xs" style={{ color: "var(--cm-muted)" }}>
            Live RPC &amp; @zama-fhe/sdk bscTestnet preset verification
          </p>
        </div>
        <button
          type="button"
          onClick={onProbeRpc}
          disabled={isProbingRpc}
          className="cm-btn-ghost inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap px-3 text-xs font-medium"
        >
          <RefreshCw className="h-4 w-4" />
          <span>{isProbingRpc ? "Probing..." : "Re-probe 97"}</span>
        </button>
      </div>

      <div className="cm-subpanel space-y-2 p-3 text-xs">
        <div className="flex items-center justify-between gap-2">
          <span style={{ color: "var(--cm-muted)" }}>RPC Status / Block</span>
          <span className="tabular-num font-medium">
            {chainSnapshot.status.toUpperCase()} · #{chainSnapshot.blockNumber ?? "pending"}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span style={{ color: "var(--cm-muted)" }}>cUSDCMock (6 dec)</span>
          <a
            href={bscScanAddressUrl(chainSnapshot.cUsdcMock.address)}
            target="_blank"
            rel="noreferrer"
            className="hash-code inline-flex items-center gap-1 underline"
            style={{ color: "var(--cm-accent)" }}
          >
            <span>
              {chainSnapshot.cUsdcMock.address.slice(0, 8)}...
              {chainSnapshot.cUsdcMock.address.slice(-4)}
            </span>
            <ExternalLink className="h-3 w-3" />
          </a>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span style={{ color: "var(--cm-muted)" }}>On-chain Token Metadata</span>
          <span className="tabular-num font-medium">
            {chainSnapshot.cUsdcMock.symbol} ({chainSnapshot.cUsdcMock.decimals ?? "?"} dec)
          </span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span style={{ color: "var(--cm-muted)" }}>Wrappers Registry</span>
          <a
            href={bscScanAddressUrl(chainSnapshot.registry.address)}
            target="_blank"
            rel="noreferrer"
            className="hash-code inline-flex items-center gap-1 underline"
            style={{ color: "var(--cm-accent)" }}
          >
            <span>
              {chainSnapshot.registry.address.slice(0, 8)}...
              {chainSnapshot.registry.address.slice(-4)}
            </span>
            <ExternalLink className="h-3 w-3" />
          </a>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span style={{ color: "var(--cm-muted)" }}>Registry Pairs / Code</span>
          <span className="tabular-num font-medium">
            {chainSnapshot.registry.deployed ? "Verified" : "Pending"} (
            {chainSnapshot.registry.pairCount ?? "—"} pairs)
          </span>
        </div>
      </div>

      <div className="cm-subpanel space-y-2 p-3 text-xs">
        <div className="flex items-center gap-1.5 font-semibold">
          <ShieldCheck className="h-4 w-4" style={{ color: "var(--cm-accent)" }} />
          <span>@zama-fhe/sdk bscTestnet + web()</span>
        </div>
        <div className="flex justify-between gap-2">
          <span style={{ color: "var(--cm-muted)" }}>Gateway / Relayer</span>
          <span className="hash-code">
            {chainSnapshot.zamaPreset.gatewayChainId} · relayer.testnet.zama.org
          </span>
        </div>
        <div className="flex justify-between gap-2">
          <span style={{ color: "var(--cm-muted)" }}>ACL Contract</span>
          <span className="hash-code">
            {chainSnapshot.zamaPreset.aclContractAddress.slice(0, 10)}...
            {chainSnapshot.zamaPreset.aclContractAddress.slice(-6)}
          </span>
        </div>
        <div className="flex justify-between gap-2">
          <span style={{ color: "var(--cm-muted)" }}>KMS Verifier</span>
          <span className="hash-code">
            {chainSnapshot.zamaPreset.kmsContractAddress.slice(0, 10)}...
            {chainSnapshot.zamaPreset.kmsContractAddress.slice(-6)}
          </span>
        </div>
        <div className="flex justify-between gap-2">
          <span style={{ color: "var(--cm-muted)" }}>Runtime Session</span>
          <span className="inline-flex items-center gap-1 font-medium">
            {sdkStatus.initialized && (
              <CheckCircle2 className="h-3.5 w-3.5" style={{ color: "var(--cm-ok)" }} />
            )}
            <span>{sdkStatus.initialized ? `Ready (${sdkStatus.mode})` : "Idle (Lazy)"}</span>
          </span>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => onInitSdk(false)}
          disabled={isBootingSdk}
          className="cm-btn-ghost flex-1 px-3 text-xs font-medium"
        >
          {isBootingSdk ? "Starting SDK..." : "Boot Zama SDK (Read-only)"}
        </button>
        <button
          type="button"
          onClick={() => onInitSdk(true)}
          disabled={isBootingSdk}
          className="cm-btn-primary flex-1 px-3 text-xs font-medium"
        >
          Connect Wallet (EIP-1193)
        </button>
      </div>
    </section>
  );
}
