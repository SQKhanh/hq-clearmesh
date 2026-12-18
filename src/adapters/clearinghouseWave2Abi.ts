import { encodeFunctionData } from "viem";

export const CLEARINGHOUSE_WAVE2_ABI = [
  {
    type: "function",
    name: "postMargin",
    stateMutability: "nonpayable",
    inputs: [
      {
        name: "encryptedAmount",
        type: "bytes32",
      },
      {
        name: "inputProof",
        type: "bytes",
      },
      {
        name: "asExcessBuffer",
        type: "bool",
      },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "fundDefaultReserve",
    stateMutability: "nonpayable",
    inputs: [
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
        name: "abiEncodedValues",
        type: "bytes",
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
    inputs: [],
    outputs: [
      {
        name: "initialMargin",
        type: "bytes32",
      },
      {
        name: "excessBuffer",
        type: "bytes32",
      },
      {
        name: "defaultContrib",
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
        name: "solvent",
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
        name: "finalizedAt",
        type: "uint48",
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
