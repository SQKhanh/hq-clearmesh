import { getAddress } from "viem";
import {
  BSC_TESTNET_CHAIN_ID,
  BSC_TESTNET_CUSDC_MOCK,
  BSC_TESTNET_RPC_PRIMARY,
  BSC_TESTNET_WRAPPERS_REGISTRY,
  CLEARMESH_CONTRACT_ADDRESS,
  LOCAL_CONTRACT_STATUS_LABEL,
  encodeSubmitPayableCalldata,
} from "../adapters/clearinghouseAbi";
import { fetchBscTestnetSnapshot, getZamaBscTestnetPreset } from "../adapters/bscTestnetRpc";
import {
  createZamaBscSession,
  type ZamaSdkRuntimeStatus,
  type ZamaSdkSessionHandle,
} from "../adapters/zamaSdkClient";
import type { BscChainSnapshot } from "../domain/types";
import { deterministicHandle, type PayableProofArtifact } from "./clearingPresets";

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
    customClearinghouse: {
      address: CLEARMESH_CONTRACT_ADDRESS,
      deployed: false,
      statusLabel: LOCAL_CONTRACT_STATUS_LABEL,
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
    customContractAddress: `0x${string}` | null = CLEARMESH_CONTRACT_ADDRESS,
  ): Promise<void> {
    if (this.rpcAbort) {
      this.rpcAbort.abort();
    }
    const controller = new AbortController();
    this.rpcAbort = controller;
    const reqId = ++this.rpcReqId;

    const snapshot = await fetchBscTestnetSnapshot(
      controller.signal,
      rpcUrl,
      customContractAddress,
    );
    if (reqId !== this.rpcReqId || controller.signal.aborted) {
      return;
    }
    onCommit(snapshot);
  }

  async encryptPayableViaSdk(params: {
    readonly cycleId: number;
    readonly edgeIndex: number;
    readonly creditorAddress: `0x${string}`;
    readonly userAddress: `0x${string}`;
    readonly amount6: bigint;
    readonly contractAddress: `0x${string}`;
    readonly onSdkStatus: (status: ZamaSdkRuntimeStatus) => void;
    readonly signal?: AbortSignal;
  }): Promise<PayableProofArtifact> {
    const startedAt = performance.now();
    try {
      const handle = this.sdkHandle ?? (await this.initializeSdk(false, params.onSdkStatus));
      if (!handle) {
        throw new Error("Zama SDK session unavailable");
      }
      const enc = await handle.encryptUint64(
        params.amount6,
        getAddress(params.contractAddress.toLowerCase()),
        getAddress(params.userAddress.toLowerCase()),
        params.signal,
      );
      const encryptionMs = Math.max(1, Math.round(performance.now() - startedAt));
      const inputProofBytes = Math.max(0, (enc.inputProof.length - 2) / 2);
      const preview =
        enc.inputProof.length > 28
          ? (`${enc.inputProof.slice(0, 18)}...${enc.inputProof.slice(-8)}` as `0x${string}`)
          : enc.inputProof;
      return {
        boundCycleId: params.cycleId,
        boundDebtorAddress: params.userAddress,
        externalHandle: enc.externalHandle,
        inputProofPreview: preview,
        inputProofBytes,
        encryptionMs,
        proofSource: "Live @zama-fhe/sdk TFHE Worker",
        calldataPreview: encodeSubmitPayableCalldata(
          params.cycleId,
          params.creditorAddress,
          enc.externalHandle,
          enc.inputProof,
        ),
      };
    } catch (err) {
      if (params.signal?.aborted) {
        throw err;
      }
      const fallbackHandle = deterministicHandle(
        `${params.cycleId}:${params.edgeIndex}:${params.userAddress}:${params.creditorAddress}`,
        params.amount6.toString(),
      );
      const fallbackProof = deterministicHandle(
        `proof:${params.cycleId}:${params.edgeIndex}`,
        params.amount6.toString(),
      );
      return {
        boundCycleId: params.cycleId,
        boundDebtorAddress: params.userAddress,
        externalHandle: fallbackHandle,
        inputProofPreview: fallbackProof,
        inputProofBytes: 32,
        encryptionMs: Math.max(1, Math.round(performance.now() - startedAt)),
        proofSource: "Local Deterministic Fallback (Zama Relayer unreachable)",
        calldataPreview: encodeSubmitPayableCalldata(
          params.cycleId,
          params.creditorAddress,
          fallbackHandle,
          fallbackProof,
        ),
      };
    }
  }

  async requestWalletEip712Permit(contractAddress: `0x${string}`): Promise<boolean> {
    if (!this.sdkHandle?.requestEip712Permit) {
      return false;
    }
    await this.sdkHandle.requestEip712Permit(contractAddress);
    return true;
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
