import { createPublicClient, http } from "viem";
import { bscTestnet as viemBscTestnet } from "viem/chains";
import { bscTestnet as zamaBscTestnet } from "@zama-fhe/sdk/chains";
import type { BscChainSnapshot } from "../domain/types";
import {
  BSC_TESTNET_CHAIN_ID,
  BSC_TESTNET_CUSDC_MOCK,
  BSC_TESTNET_RPC_PRIMARY,
  BSC_TESTNET_WRAPPERS_REGISTRY,
  ERC7984_VIEW_ABI,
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

export async function fetchBscTestnetSnapshot(
  signal?: AbortSignal,
  rpcUrl: string = BSC_TESTNET_RPC_PRIMARY,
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
    const [
      chainId,
      blockBigInt,
      cUsdcCode,
      regCode,
      tokenName,
      tokenSymbol,
      tokenDecimals,
    ] = await Promise.all([
      client.getChainId(),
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

    const cUsdcDeployed = Boolean(cUsdcCode && cUsdcCode !== "0x");
    const regDeployed = Boolean(regCode && regCode !== "0x");

    return {
      status: cUsdcDeployed && regDeployed ? "live" : "degraded",
      chainId,
      blockNumber: Number(blockBigInt),
      rpcEndpoint: rpcUrl,
      cUsdcMock: {
        address: BSC_TESTNET_CUSDC_MOCK,
        deployed: cUsdcDeployed,
        name: tokenName,
        symbol: tokenSymbol,
        decimals: Number(tokenDecimals),
      },
      registry: {
        address: BSC_TESTNET_WRAPPERS_REGISTRY,
        deployed: regDeployed,
        pairCount,
      },
      zamaPreset: preset,
      fetchedAtIso: new Date().toISOString(),
      errorMessage: null,
    };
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
