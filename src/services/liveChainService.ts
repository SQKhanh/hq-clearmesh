import { BSC_TESTNET_CHAIN_ID, BSC_TESTNET_CUSDC_MOCK, BSC_TESTNET_RPC_PRIMARY, BSC_TESTNET_WRAPPERS_REGISTRY } from "../adapters/clearinghouseAbi";
import { fetchBscTestnetSnapshot, getZamaBscTestnetPreset } from "../adapters/bscTestnetRpc";
import {
  createZamaBscSession,
  type ZamaSdkRuntimeStatus,
  type ZamaSdkSessionHandle,
} from "../adapters/zamaSdkClient";
import type { BscChainSnapshot } from "../domain/types";

export function createInitialSnapshot(): BscChainSnapshot {
  return {
    status: "loading",
    chainId: BSC_TESTNET_CHAIN_ID,
    blockNumber: null,
    rpcEndpoint: BSC_TESTNET_RPC_PRIMARY,
    cUsdcMock: {
      address: BSC_TESTNET_CUSDC_MOCK,
      deployed: false,
      name: "Confidential USDC (Mock)",
      symbol: "cUSDCMock",
      decimals: null,
    },
    registry: {
      address: BSC_TESTNET_WRAPPERS_REGISTRY,
      deployed: false,
      pairCount: null,
    },
    zamaPreset: getZamaBscTestnetPreset(),
    fetchedAtIso: new Date().toISOString(),
    errorMessage: null,
  };
}

export function createInitialSdkStatus(): ZamaSdkRuntimeStatus {
  const preset = getZamaBscTestnetPreset();
  return {
    initialized: false,
    mode: "readonly-viem",
    chainId: preset.chainId,
    relayerUrl: preset.relayerUrl,
    connectedAccount: null,
    error: null,
  };
}

export class LiveChainCoordinator {
  private rpcAbort: AbortController | null = null;
  private rpcReqId = 0;
  private sdkReqId = 0;
  private sdkHandle: ZamaSdkSessionHandle | null = null;

  async refreshBscSnapshot(
    onCommit: (snapshot: BscChainSnapshot) => void,
    rpcUrl: string = BSC_TESTNET_RPC_PRIMARY,
  ): Promise<void> {
    if (this.rpcAbort) {
      this.rpcAbort.abort();
    }
    const controller = new AbortController();
    this.rpcAbort = controller;
    const reqId = ++this.rpcReqId;

    const snapshot = await fetchBscTestnetSnapshot(controller.signal, rpcUrl);
    if (reqId !== this.rpcReqId || controller.signal.aborted) {
      return;
    }
    onCommit(snapshot);
  }

  async initializeSdk(
    requestWallet: boolean,
    onCommit: (status: ZamaSdkRuntimeStatus) => void,
    rpcUrl: string = BSC_TESTNET_RPC_PRIMARY,
  ): Promise<ZamaSdkSessionHandle | null> {
    const reqId = ++this.sdkReqId;
    try {
      if (this.sdkHandle) {
        this.sdkHandle.dispose();
        this.sdkHandle = null;
      }
      const handle = await createZamaBscSession(rpcUrl, requestWallet);
      if (reqId !== this.sdkReqId) {
        handle.dispose();
        return null;
      }
      this.sdkHandle = handle;
      onCommit(handle.status);
      return handle;
    } catch (err) {
      if (reqId !== this.sdkReqId) {
        return null;
      }
      const preset = getZamaBscTestnetPreset();
      onCommit({
        initialized: false,
        mode: "readonly-viem",
        chainId: preset.chainId,
        relayerUrl: preset.relayerUrl,
        connectedAccount: null,
        error: err instanceof Error ? err.message : "Failed to initialize Zama SDK",
      });
      return null;
    }
  }

  dispose(): void {
    if (this.rpcAbort) {
      this.rpcAbort.abort();
      this.rpcAbort = null;
    }
    if (this.sdkHandle) {
      this.sdkHandle.dispose();
      this.sdkHandle = null;
    }
  }
}
