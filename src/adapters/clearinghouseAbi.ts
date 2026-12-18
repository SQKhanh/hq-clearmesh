import { encodeFunctionData, getAddress } from "viem";

export const BSC_TESTNET_CHAIN_ID = 97;
export const BSC_TESTNET_RPC_PRIMARY = "https://bsc-testnet-rpc.publicnode.com";
export const BSC_TESTNET_RPC_FALLBACK = "https://bsc-testnet.bnbchain.org";
export const BSCSCAN_TESTNET_BASE = "https://testnet.bscscan.com";

export const BSC_TESTNET_CUSDC_MOCK = "0xbD875FBC6048461f703691793049Da082CeF9e78" as const;
export const BSC_TESTNET_WRAPPERS_REGISTRY = "0x84c5B9669b1BA109D31096c64AFEF1473Ac4Db43" as const;
export const LOCAL_CONTRACT_STATUS_LABEL =
  "Local Hardhat FHEVM Contract (Ready for BSC Testnet 97 deploy via scripts/deploy-bsc-testnet.cjs)";

export function isValidEvmAddress(value: string): value is `0x${string}` {
  return /^0x[a-fA-F0-9]{40}$/.test(value);
}

const rawEnvClearinghouse: unknown =
  typeof import.meta !== "undefined"
    ? (import.meta as { env?: Record<string, unknown> }).env?.VITE_CLEARMESH_CONTRACT_ADDRESS
    : undefined;

export const CLEARMESH_CONTRACT_ADDRESS: `0x${string}` | null =
  typeof rawEnvClearinghouse === "string" && isValidEvmAddress(rawEnvClearinghouse)
    ? rawEnvClearinghouse
    : null;

export function bscScanAddressUrl(address: string): string {
  return `${BSCSCAN_TESTNET_BASE}/address/${address}`;
}

export const ERC7984_VIEW_ABI = [
  {
    type: "function",
    name: "name",
    stateMutability: "view",
    inputs: [],
    outputs: [
      {
        name: "",
        type: "string",
      },
    ],
  },
  {
    type: "function",
    name: "symbol",
    stateMutability: "view",
    inputs: [],
    outputs: [
      {
        name: "",
        type: "string",
      },
    ],
  },
  {
    type: "function",
    name: "decimals",
    stateMutability: "view",
    inputs: [],
    outputs: [
      {
        name: "",
        type: "uint8",
      },
    ],
  },
  {
    type: "function",
    name: "confidentialBalanceOf",
    stateMutability: "view",
    inputs: [
      {
        name: "account",
        type: "address",
      },
    ],
    outputs: [
      {
        name: "",
        type: "bytes32",
      },
    ],
  },
  {
    type: "function",
    name: "isOperator",
    stateMutability: "view",
    inputs: [
      {
        name: "holder",
        type: "address",
      },
      {
        name: "spender",
        type: "address",
      },
    ],
    outputs: [
      {
        name: "",
        type: "bool",
      },
    ],
  },
  {
    type: "function",
    name: "setOperator",
    stateMutability: "nonpayable",
    inputs: [
      {
        name: "operator",
        type: "address",
      },
      {
        name: "until",
        type: "uint48",
      },
    ],
    outputs: [],
  },
] as const;

export const WRAPPERS_REGISTRY_ABI = [
  {
    type: "function",
    name: "getTokenConfidentialTokenPairsLength",
    stateMutability: "view",
    inputs: [],
    outputs: [
      {
        name: "",
        type: "uint256",
      },
    ],
  },
] as const;

export const CLEARINGHOUSE_ABI = [
  {
    type: "function",
    name: "createCycle",
    stateMutability: "nonpayable",
    inputs: [
      {
        name: "participants",
        type: "address[]",
      },
      {
        name: "cToken",
        type: "address",
      },
      {
        name: "submissionDeadline",
        type: "uint48",
      },
    ],
    outputs: [
      {
        name: "cycleId",
        type: "uint256",
      },
    ],
  },
  {
    type: "function",
    name: "submitEncryptedPayable",
    stateMutability: "nonpayable",
    inputs: [
      {
        name: "cycleId",
        type: "uint256",
      },
      {
        name: "creditor",
        type: "address",
      },
      {
        name: "encryptedAmount",
        type: "bytes32",
      },
      {
        name: "inputProof",
        type: "bytes",
      },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "closeCycle",
    stateMutability: "nonpayable",
    inputs: [
      {
        name: "cycleId",
        type: "uint256",
      },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "settleNetDeficit",
    stateMutability: "nonpayable",
    inputs: [
      {
        name: "cycleId",
        type: "uint256",
      },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "claimNetSurplus",
    stateMutability: "nonpayable",
    inputs: [
      {
        name: "cycleId",
        type: "uint256",
      },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "cancelExpiredCycle",
    stateMutability: "nonpayable",
    inputs: [
      {
        name: "cycleId",
        type: "uint256",
      },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "refundCancelledDeposit",
    stateMutability: "nonpayable",
    inputs: [
      {
        name: "cycleId",
        type: "uint256",
      },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "isBoolHandleAllowed",
    stateMutability: "view",
    inputs: [
      {
        name: "handle",
        type: "bytes32",
      },
      {
        name: "account",
        type: "address",
      },
    ],
    outputs: [
      {
        name: "",
        type: "bool",
      },
    ],
  },
] as const;

export function encodeSubmitPayableCalldata(
  cycleId: number,
  creditor: `0x${string}`,
  externalHandle: `0x${string}`,
  inputProof: `0x${string}`,
): `0x${string}` {
  return encodeFunctionData({
    abi: CLEARINGHOUSE_ABI,
    functionName: "submitEncryptedPayable",
    args: [
      BigInt(cycleId),
      getAddress(creditor.toLowerCase()),
      externalHandle,
      inputProof,
    ],
  });
}
