import { createPublicClient, http } from "viem";
import { bscTestnet as viemBscTestnet } from "viem/chains";
import { bscTestnet as zamaBscTestnet } from "@zama-fhe/sdk/chains";
import type { BscChainSnapshot } from "../domain/types";
import {
  BSC_TESTNET_CHAIN_ID,
  BSC_TESTNET_CUSDC_MOCK,
  BSC_TESTNET_RPC_PRIMARY,
  BSC_TESTNET_WRAPPERS_REGISTRY,
  CLEARMESH_CONTRACT_ADDRESS,
  ERC7984_VIEW_ABI,
  LOCAL_CONTRACT_STATUS_LABEL,
  WRAPPERS_REGISTRY_ABI,
} from "./clearinghouseAbi";

export function getZamaBscTestnetPreset() {
  return {
    chainId: zamaBscTestnet.id,
    gatewayChainId: zamaBscTestnet.gatewayChainId,
    relayerUrl: zamaBscTestnet.relayerUrl,
    aclContractAddress: zamaBscTestnet.aclContractAddress,
    kmsContractAddress: zamaBscTestnet.kmsContractAddress,
    inputVerifierContractAddress: zamaBscTestnet.inputVerifierContractAddress,
    registryAddress: zamaBscTestnet.registryAddress,
  };
}

export function evaluateChainSnapshot(params: {
  readonly chainId: number;
  readonly blockNumber: number | null;
  readonly rpcUrl: string;
  readonly cUsdcDeployed: boolean;
  readonly regDeployed: boolean;
  readonly tokenName: string;
  readonly tokenSymbol: string;
  readonly tokenDecimals: number | null;
  readonly pairCount: number | null;
  readonly customContractAddress?: `0x${string}` | null;
  readonly customContractDeployed?: boolean;
}): BscChainSnapshot {
  const preset = getZamaBscTestnetPreset();
  const targetContract = params.customContractAddress ?? CLEARMESH_CONTRACT_ADDRESS;
  const customDeployed = Boolean(params.customContractDeployed && targetContract);
  const customClearinghouse = targetContract
    ? {
        address: targetContract,
        deployed: customDeployed,
        statusLabel: customDeployed
          ? "Deployed Bytecode Verified on BSC 97"
          : "No Bytecode at Custom Address on BSC 97",
      }
    : {
        address: null,
        deployed: false,
        statusLabel: LOCAL_CONTRACT_STATUS_LABEL,
      };
  if (params.chainId !== BSC_TESTNET_CHAIN_ID) {
    return {
      status: "error",
      chainId: params.chainId,
      blockNumber: params.blockNumber,
      rpcEndpoint: params.rpcUrl,
      cUsdcMock: {
        address: BSC_TESTNET_CUSDC_MOCK,
        deployed: false,
        name: params.tokenName,
        symbol: params.tokenSymbol,
        decimals: params.tokenDecimals,
      },
      registry: {
        address: BSC_TESTNET_WRAPPERS_REGISTRY,
        deployed: false,
        pairCount: null,
      },
      customClearinghouse,
      zamaPreset: preset,
      fetchedAtIso: new Date().toISOString(),
      errorMessage: `Chain ID mismatch: expected ${BSC_TESTNET_CHAIN_ID}, got ${params.chainId}`,
    };
  }

  return {
    status: params.cUsdcDeployed && params.regDeployed ? "live" : "degraded",
    chainId: params.chainId,
    blockNumber: params.blockNumber,
    rpcEndpoint: params.rpcUrl,
    cUsdcMock: {
      address: BSC_TESTNET_CUSDC_MOCK,
      deployed: params.cUsdcDeployed,
      name: params.tokenName,
      symbol: params.tokenSymbol,
      decimals: params.tokenDecimals,
    },
    registry: {
      address: BSC_TESTNET_WRAPPERS_REGISTRY,
      deployed: params.regDeployed,
      pairCount: params.pairCount,
    },
    customClearinghouse,
    zamaPreset: preset,
    fetchedAtIso: new Date().toISOString(),
    errorMessage: null,
  };
}

export async function fetchBscTestnetSnapshot(
  signal?: AbortSignal,
  rpcUrl: string = BSC_TESTNET_RPC_PRIMARY,
  customContractAddress: `0x${string}` | null = CLEARMESH_CONTRACT_ADDRESS,
): Promise<BscChainSnapshot> {
  const preset = getZamaBscTestnetPreset();
  const client = createPublicClient({
    chain: viemBscTestnet,
    transport: http(rpcUrl, {
      timeout: 8_000,
      retryCount: 1,
      fetchOptions: signal ? { signal } : undefined,
    }),
  });

  try {
    const chainId = await client.getChainId();
    if (chainId !== BSC_TESTNET_CHAIN_ID) {
      return evaluateChainSnapshot({
        chainId,
        blockNumber: null,
        rpcUrl,
        cUsdcDeployed: false,
        regDeployed: false,
        tokenName: "Confidential USDC (Mock)",
        tokenSymbol: "cUSDCMock",
        tokenDecimals: null,
        pairCount: null,
      });
    }

    const [
      blockBigInt,
      cUsdcCode,
      regCode,
      tokenName,
      tokenSymbol,
      tokenDecimals,
    ] = await Promise.all([
      client.getBlockNumber(),
      client.getCode({ address: BSC_TESTNET_CUSDC_MOCK }),
      client.getCode({ address: BSC_TESTNET_WRAPPERS_REGISTRY }),
      client.readContract({
        address: BSC_TESTNET_CUSDC_MOCK,
        abi: ERC7984_VIEW_ABI,
        functionName: "name",
      }),
      client.readContract({
        address: BSC_TESTNET_CUSDC_MOCK,
        abi: ERC7984_VIEW_ABI,
        functionName: "symbol",
      }),
      client.readContract({
        address: BSC_TESTNET_CUSDC_MOCK,
        abi: ERC7984_VIEW_ABI,
        functionName: "decimals",
      }),
    ]);

    let pairCount: number | null = null;
    try {
      const len = await client.readContract({
        address: BSC_TESTNET_WRAPPERS_REGISTRY,
        abi: WRAPPERS_REGISTRY_ABI,
        functionName: "getTokenConfidentialTokenPairsLength",
      });
      pairCount = Number(len);
    } catch {
      pairCount = null;
    }

    let customContractDeployed = false;
    if (customContractAddress) {
      try {
        const customCode = await client.getCode({ address: customContractAddress });
        customContractDeployed = Boolean(customCode && customCode !== "0x");
      } catch {
        customContractDeployed = false;
      }
    }

    return evaluateChainSnapshot({
      chainId,
      blockNumber: Number(blockBigInt),
      rpcUrl,
      cUsdcDeployed: Boolean(cUsdcCode && cUsdcCode !== "0x"),
      regDeployed: Boolean(regCode && regCode !== "0x"),
      tokenName,
      tokenSymbol,
      tokenDecimals: Number(tokenDecimals),
      pairCount,
      customContractAddress,
      customContractDeployed,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "RPC probe failed";
    return {
      status: "degraded",
      chainId: BSC_TESTNET_CHAIN_ID,
      blockNumber: null,
      rpcEndpoint: rpcUrl,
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
      zamaPreset: preset,
      fetchedAtIso: new Date().toISOString(),
      errorMessage: message,
    };
  }
}
