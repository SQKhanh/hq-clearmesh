export type TabId =
  | "vault"
  | "payables"
  | "netting"
  | "settlement";

export type ThemeMode =
  | "light"
  | "dark";

export type CycleStatus =
  | "OPEN"
  | "CLOSED"
  | "SETTLED"
  | "CANCELLED";

export interface DeskEntity {
  readonly id: string;
  readonly label: string;
  readonly address: `0x${string}`;
  readonly wrappedBalance6: bigint;
  readonly underlyingBalance18: bigint;
  readonly initialMargin6: bigint;
  readonly excessBuffer6: bigint;
  readonly defaultContrib6: bigint;
}

export interface RawPayableEdge {
  readonly from: string;
  readonly to: string;
  readonly amount6: bigint;
}

export type ProofSource =
  | "Cycle Preset Ciphertext"
  | "Live @zama-fhe/sdk TFHE Worker"
  | "Local Deterministic Fallback (Zama Relayer unreachable)";

export interface EncryptedPayableCommitment {
  readonly id: string;
  readonly index: number;
  readonly debtor: `0x${string}`;
  readonly debtorLabel: string;
  readonly creditor: `0x${string}`;
  readonly creditorLabel: string;
  readonly ciphertextHandle: `0x${string}`;
  readonly inputProofPreview: `0x${string}`;
  readonly inputProofBytes: number;
  readonly encryptionMs: number;
  readonly proofSource: ProofSource;
  readonly calldataPreview: `0x${string}`;
  readonly disclosedAuditors: readonly `0x${string}`[];
  readonly hcuCost: number;
  readonly submittedAtIso: string;
}

export interface NetPositionRecord {
  readonly address: `0x${string}`;
  readonly label: string;
  readonly inflow6: bigint;
  readonly outflow6: bigint;
  readonly netAmount6: bigint;
  readonly isCreditor: boolean;
  readonly netHandle: `0x${string}`;
  readonly isCreditorHandle: `0x${string}`;
  readonly legFundedOk: boolean;
  readonly settled: boolean;
}

export interface NettingSummary {
  readonly inflows: ReadonlyMap<string, bigint>;
  readonly outflows: ReadonlyMap<string, bigint>;
  readonly netSigned: ReadonlyMap<string, bigint>;
  readonly grossVolume6: bigint;
  readonly totalDeficit6: bigint;
  readonly totalSurplus6: bigint;
  readonly conservationResidual6: bigint;
  readonly capitalEfficiencyRatio: number;
  readonly liquiditySavedPct: number;
  readonly overflowRejectedCount: number;
}

export interface AclHandleEntry {
  readonly handle: `0x${string}`;
  readonly ownerIndex: number;
  readonly aclBitmask: bigint | number;
  readonly isPubliclyDecryptable: boolean;
  readonly hcuCost: number;
}

export interface AclAuditSummary {
  readonly totalHandles: number;
  readonly isolatedCount: number;
  readonly violationCount: number;
  readonly publicLeakCount: number;
  readonly totalHcu: number;
}

export interface HcuBudgetReport {
  readonly perPayableHcu: number;
  readonly closeCycleHcu: number;
  readonly waterfallStepHcu: number;
  readonly macroAuditHcu: number;
  readonly naiveMatrixHcu: number;
  readonly txSoftCap: number;
  readonly txHardCap: number;
  readonly savingsRatio: number;
}

export interface WrapQuote {
  readonly underlyingInput18: bigint;
  readonly confidentialOutput6: bigint;
  readonly consumedUnderlying18: bigint;
  readonly dustRemainder18: bigint;
}

export interface AuditCertificate {
  readonly protocol: "ClearMesh";
  readonly network: "BSC Testnet (Chain ID 97)";
  readonly cycleId: number;
  readonly cycleStatus: CycleStatus;
  readonly clearinghouseAddress: string;
  readonly confidentialTokenAddress: `0x${string}`;
  readonly registryAddress: `0x${string}`;
  readonly participantCount: number;
  readonly encryptedEdgeCount: number;
  readonly grossVolumeUsdt: string;
  readonly netLiquidityUsdt: string;
  readonly conservationResidualUsdt: string;
  readonly capitalEfficiencyMultiplier: string;
  readonly totalPerTxHcu: number;
  readonly aclViolations: number;
  readonly publicLeakCount: number;
  readonly generatedAtIso: string;
  readonly entities: readonly {
    readonly label: string;
    readonly address: `0x${string}`;
    readonly netHandle: `0x${string}`;
    readonly role: "CREDITOR" | "DEBTOR" | "FLAT" | "ACL_SEALED";
    readonly netAmountUsdt: string;
    readonly settled: boolean;
  }[];
}

export interface BscChainSnapshot {
  readonly status: "live" | "degraded" | "error" | "loading";
  readonly chainId: number;
  readonly blockNumber: number | null;
  readonly rpcEndpoint: string;
  readonly cUsdcMock: {
    readonly address: `0x${string}`;
    readonly deployed: boolean;
    readonly name: string;
    readonly symbol: string;
    readonly decimals: number | null;
  };
  readonly registry: {
    readonly address: `0x${string}`;
    readonly deployed: boolean;
    readonly pairCount: number | null;
  };
  readonly customClearinghouse?: {
    readonly address: `0x${string}` | null;
    readonly deployed: boolean;
    readonly statusLabel: string;
  };
  readonly zamaPreset: {
    readonly chainId: number;
    readonly gatewayChainId: number;
    readonly relayerUrl: string;
    readonly aclContractAddress: `0x${string}`;
    readonly kmsContractAddress: `0x${string}`;
    readonly inputVerifierContractAddress: `0x${string}`;
    readonly registryAddress: `0x${string}` | undefined;
  };
  readonly fetchedAtIso: string;
  readonly errorMessage: string | null;
}

export interface WaterfallStressScenario {
  readonly shockMemberIndices: readonly number[];
}

export interface WaterfallStressSummary {
  readonly scenarioCount: number;
  readonly pvpPreservedCount: number;
  readonly tier4CancelCount: number;
  readonly totalShortfall6: bigint;
  readonly tier1DrawnTotal6: bigint;
  readonly tier2DrawnTotal6: bigint;
  readonly tier3DrawnTotal6: bigint;
  readonly uncoveredTotal6: bigint;
  readonly maxSingleScenarioUncovered6: bigint;
}

export interface InteractiveWaterfallStressResult {
  readonly shockLabel: string;
  readonly shockAmount6: bigint;
  readonly tierBreakdownRevealed: boolean;
  readonly tier1Drawn6: bigint;
  readonly tier2Drawn6: bigint;
  readonly tier3Drawn6: bigint;
  readonly uncoveredTier4_6: bigint;
  readonly pvpFinalityPreserved: boolean;
  readonly monteCarloSummary: WaterfallStressSummary;
}
