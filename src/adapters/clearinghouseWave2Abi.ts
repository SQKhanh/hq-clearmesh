import { encodeFunctionData } from "viem";

export const CLEARINGHOUSE_WAVE2_ABI = [
  {
    type: "function",
    name: "optInToCycle",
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
    name: "postMargin",
    stateMutability: "nonpayable",
    inputs: [
      {
        name: "cToken",
        type: "address",
      },
      {
        name: "isExcessBuffer",
        type: "bool",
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
    name: "fundCycleDefaultReserve",
    stateMutability: "nonpayable",
    inputs: [
      {
        name: "cycleId",
        type: "uint256",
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
    name: "withdrawCycleDefaultReserve",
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
    name: "executeDefaultWaterfall",
    stateMutability: "nonpayable",
    inputs: [
      {
        name: "cycleId",
        type: "uint256",
      },
      {
        name: "defaulter",
        type: "address",
      },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "grantAuditorReadAccess",
    stateMutability: "nonpayable",
    inputs: [
      {
        name: "cycleId",
        type: "uint256",
      },
      {
        name: "edgeIndex",
        type: "uint256",
      },
      {
        name: "auditor",
        type: "address",
      },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "requestCycleMacroAudit",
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
    name: "finalizeCycleWithMacroProof",
    stateMutability: "nonpayable",
    inputs: [
      {
        name: "cycleId",
        type: "uint256",
      },
      {
        name: "clearSolvent",
        type: "bool",
      },
      {
        name: "clearGrossVolume",
        type: "uint64",
      },
      {
        name: "clearNetVolume",
        type: "uint64",
      },
      {
        name: "decryptionProof",
        type: "bytes",
      },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "getMyLegFundedHandle",
    stateMutability: "view",
    inputs: [
      {
        name: "cycleId",
        type: "uint256",
      },
      {
        name: "participant",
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
    name: "getMyMarginHandles",
    stateMutability: "view",
    inputs: [
      {
        name: "cToken",
        type: "address",
      },
      {
        name: "participant",
        type: "address",
      },
    ],
    outputs: [
      {
        name: "initialMarginHandle",
        type: "bytes32",
      },
      {
        name: "excessBufferHandle",
        type: "bytes32",
      },
    ],
  },
  {
    type: "function",
    name: "getCycleDefaultReserveHandles",
    stateMutability: "view",
    inputs: [
      {
        name: "cycleId",
        type: "uint256",
      },
      {
        name: "contributor",
        type: "address",
      },
    ],
    outputs: [
      {
        name: "cycleFundHandle",
        type: "bytes32",
      },
      {
        name: "contributorHandle",
        type: "bytes32",
      },
    ],
  },
  {
    type: "function",
    name: "getMacroAttestation",
    stateMutability: "view",
    inputs: [
      {
        name: "cycleId",
        type: "uint256",
      },
    ],
    outputs: [
      {
        name: "attested",
        type: "bool",
      },
      {
        name: "clearGrossVolume",
        type: "uint64",
      },
      {
        name: "clearNetVolume",
        type: "uint64",
      },
    ],
  },
] as const;

export function encodeGrantAuditorCalldata(
  cycleId: number,
  edgeIndex: number,
  auditor: `0x${string}`,
): `0x${string}` {
  return encodeFunctionData({
    abi: CLEARINGHOUSE_WAVE2_ABI,
    functionName: "grantAuditorReadAccess",
    args: [BigInt(cycleId), BigInt(edgeIndex), auditor],
  });
}

export function encodeExecuteWaterfallCalldata(
  cycleId: number,
  defaulter: `0x${string}`,
): `0x${string}` {
  return encodeFunctionData({
    abi: CLEARINGHOUSE_WAVE2_ABI,
    functionName: "executeDefaultWaterfall",
    args: [BigInt(cycleId), defaulter],
  });
}
