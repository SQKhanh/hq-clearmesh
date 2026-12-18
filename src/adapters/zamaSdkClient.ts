import { createPublicClient, createWalletClient, custom, http, type EIP1193Provider } from "viem";
import { bscTestnet as viemBscTestnet } from "viem/chains";
import { bscTestnet as zamaBscTestnet, type FheChain } from "@zama-fhe/sdk/chains";
import { BSC_TESTNET_CHAIN_ID, BSC_TESTNET_RPC_PRIMARY } from "./clearinghouseAbi";

export interface ZamaSdkRuntimeStatus {
  readonly initialized: boolean;
  readonly mode: "readonly-viem" | "wallet-eip1193";
  readonly chainId: number;
  readonly relayerUrl: string;
  readonly connectedAccount: `0x${string}` | null;
  readonly error: string | null;
}

export interface ZamaSdkSessionHandle {
  readonly status: ZamaSdkRuntimeStatus;
  readonly encryptUint64: (
    value: bigint,
    contractAddress: `0x${string}`,
    userAddress: `0x${string}`,
    signal?: AbortSignal,
  ) => Promise<{
    readonly externalHandle: `0x${string}`;
    readonly inputProof: `0x${string}`;
  }>;
  readonly requestEip712Permit?: (contractAddress: `0x${string}`) => Promise<`0x${string}`>;
  readonly dispose: () => void;
}

interface Eip1193Window {
  ethereum?: EIP1193Provider;
}

export function assertEip1193Provider(
  requestWallet: boolean,
  provider: EIP1193Provider | undefined,
): EIP1193Provider | undefined {
  if (requestWallet && !provider) {
    throw new Error(
      "No EIP-1193 wallet provider detected. Install MetaMask or Rabby, or use 'Boot Zama SDK (Read-only)'.",
    );
  }
  return provider;
}

function parseChainId(rawChainId: unknown): number {
  if (typeof rawChainId === "number") {
    return rawChainId;
  }
  if (typeof rawChainId === "string") {
    return rawChainId.startsWith("0x")
      ? Number.parseInt(rawChainId, 16)
      : Number.parseInt(rawChainId, 10);
  }
  return -1;
}

export async function ensureBscTestnetWalletChain(
  ethProvider: EIP1193Provider,
): Promise<void> {
  const currentId = parseChainId(await ethProvider.request({ method: "eth_chainId" }));
  if (currentId === BSC_TESTNET_CHAIN_ID) {
    return;
  }
  try {
    await ethProvider.request({
      method: "wallet_switchEthereumChain",
      params: [
        {
          chainId: "0x61",
        },
      ],
    });
  } catch {
    throw new Error(
      `Wrong wallet chain (${currentId}): switch wallet to BSC Testnet Chain ID 97 (0x61) before signing EIP-712 permit.`,
    );
  }
  const switchedId = parseChainId(await ethProvider.request({ method: "eth_chainId" }));
  if (switchedId !== BSC_TESTNET_CHAIN_ID) {
    throw new Error(
      `Wrong wallet chain (${switchedId}): switch wallet to BSC Testnet Chain ID 97 (0x61) before signing EIP-712 permit.`,
    );
  }
}

export async function createZamaBscSession(
  rpcUrl: string = BSC_TESTNET_RPC_PRIMARY,
  requestWallet: boolean = false,
): Promise<ZamaSdkSessionHandle> {
  const rawProvider = (globalThis as unknown as Eip1193Window).ethereum;
  const ethProvider = assertEip1193Provider(requestWallet, rawProvider);

  const [
    sdkMod,
    viemMod,
    webMod,
  ] = await Promise.all([
    import("@zama-fhe/sdk"),
    import("@zama-fhe/sdk/viem"),
    import("@zama-fhe/sdk/web"),
  ]);

  const chain: FheChain = {
    ...zamaBscTestnet,
    network: rpcUrl,
  };

  const publicClient = createPublicClient({
    chain: viemBscTestnet,
    transport: http(rpcUrl),
  });

  let connectedAccount: `0x${string}` | null = null;
  let sdkInstance: InstanceType<typeof sdkMod.ZamaSDK>;
  let mode: "readonly-viem" | "wallet-eip1193" = "readonly-viem";
  let requestEip712Permit: ((contractAddress: `0x${string}`) => Promise<`0x${string}`>) | undefined;

  const createReadonlySdk = () => {
    const config = sdkMod.createConfig({
      chains: [chain],
      provider: new viemMod.ViemProvider({ publicClient }),
      storage: sdkMod.memoryStorage,
      permitStorage: sdkMod.memoryStorage,
      relayers: {
        [chain.id]: webMod.web({
          offloadEncrypt: "auto",
        }),
      },
    });
    return new sdkMod.ZamaSDK(config);
  };

  if (requestWallet && ethProvider) {
    const accounts = (await ethProvider.request({
      method: "eth_requestAccounts",
    })) as `0x${string}`[];
    connectedAccount = accounts[0] ?? null;
    if (!connectedAccount) {
      throw new Error("Wallet authorization failed: no account granted by EIP-1193 provider.");
    }
    const accountAddr = connectedAccount;
    const walletClient = createWalletClient({
      account: accountAddr,
      chain: viemBscTestnet,
      transport: custom(ethProvider),
    });
    const config = viemMod.createConfig({
      chains: [chain],
      publicClient,
      walletClient,
      ethereum: ethProvider,
      storage: sdkMod.memoryStorage,
      permitStorage: sdkMod.memoryStorage,
      relayers: {
        [chain.id]: webMod.web({
          offloadEncrypt: "auto",
        }),
      },
    });
    sdkInstance = new sdkMod.ZamaSDK(config);
    mode = "wallet-eip1193";
    requestEip712Permit = async (contractAddress: `0x${string}`) => {
      await ensureBscTestnetWalletChain(ethProvider);
      return walletClient.signTypedData({
        account: accountAddr,
        domain: {
          name: "Authorization token",
          version: "1",
          chainId: chain.id,
          verifyingContract: contractAddress,
        },
        types: {
          Reencrypt: [
            {
              name: "publicKey",
              type: "bytes32",
            },
          ],
        },
        primaryType: "Reencrypt",
        message: {
          publicKey: "0x0000000000000000000000000000000000000000000000000000000000000000",
        },
      });
    };
  } else {
    sdkInstance = createReadonlySdk();
  }

  return {
    status: {
      initialized: true,
      mode,
      chainId: chain.id,
      relayerUrl: chain.relayerUrl,
      connectedAccount,
      error: null,
    },
    ...(requestEip712Permit ? { requestEip712Permit } : {}),
    async encryptUint64(value, contractAddress, userAddress, signal) {
      const result = await sdkInstance.encrypt(
        {
          values: [
            {
              type: "euint64",
              value,
            },
          ],
          contractAddress,
          userAddress,
        },
        signal ? { signal } : undefined,
      );
      return {
        externalHandle: result.encryptedValues[0] ?? "0x00",
        inputProof: result.inputProof,
      };
    },
    dispose() {
      sdkInstance.terminate();
    },
  };
}
