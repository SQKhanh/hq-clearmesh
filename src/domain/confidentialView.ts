import { formatMicroUsdt } from "./bigintMath";
import type {
  DeskEntity,
  EncryptedPayableCommitment,
  NetPositionRecord,
  RawPayableEdge,
} from "./types";

export interface CanvasDeskView {
  readonly deskId: string;
  readonly shortLabel: string;
  readonly label: string;
  readonly revealed: boolean;
  readonly netHandle: `0x${string}`;
  readonly grossNum: number | null;
  readonly netNum: number | null;
  readonly grossFlowUsdt: string | null;
  readonly netAmountUsdt: string | null;
}

export interface SettlementDeskView {
  readonly deskId: string;
  readonly address: `0x${string}`;
  readonly label: string;
  readonly revealed: boolean;
  readonly roleLabel: "CREDITOR" | "DEBTOR" | "FLAT" | "ACL_SEALED";
  readonly transferDisplay: string;
  readonly legVerifyDisplay:
    | "ACL_SEALED"
    | "VERIFIED (paid == due)"
    | "SILENT-0 DEFAULT"
    | "PENDING"
    | "FLAT (0 due)";
  readonly netHandle: `0x${string}`;
  readonly settled: boolean;
}

export interface EdgeDisclosureView {
  readonly index: number;
  readonly debtorLabel: string;
  readonly creditorLabel: string;
  readonly debtor: `0x${string}`;
  readonly creditor: `0x${string}`;
  readonly ciphertextHandle: `0x${string}`;
  readonly disclosedAuditors: readonly `0x${string}`[];
  readonly accessStatus: "PARTY_UNLOCKED" | "AUDITOR_GRANTED" | "ACL_SEALED";
  readonly amountDisplay: string;
}

export function buildCanvasDeskViews(
  desks: readonly DeskEntity[],
  positions: readonly NetPositionRecord[],
  decryptedDeskIds: ReadonlySet<string>,
): readonly CanvasDeskView[] {
  return positions.map((pos) => {
    const desk = desks.find((d) => d.address === pos.address);
    const deskId = desk?.id ?? pos.address;
    const revealed = desk !== undefined && decryptedDeskIds.has(desk.id);
    const shortLabel = pos.label.split(" ")[1] ?? pos.label;

    if (!revealed) {
      return {
        deskId,
        shortLabel,
        label: pos.label,
        revealed: false,
        netHandle: pos.netHandle,
        grossNum: null,
        netNum: null,
        grossFlowUsdt: null,
        netAmountUsdt: null,
      };
    }

    const gross6 = pos.inflow6 + pos.outflow6;
    return {
      deskId,
      shortLabel,
      label: pos.label,
      revealed: true,
      netHandle: pos.netHandle,
      grossNum: Number(gross6) / 1_000_000,
      netNum: Number(pos.netAmount6) / 1_000_000,
      grossFlowUsdt: formatMicroUsdt(gross6),
      netAmountUsdt: formatMicroUsdt(pos.netAmount6),
    };
  });
}

export function buildSettlementDeskViews(
  desks: readonly DeskEntity[],
  positions: readonly NetPositionRecord[],
  decryptedDeskIds: ReadonlySet<string>,
): readonly SettlementDeskView[] {
  return positions.map((pos) => {
    const desk = desks.find((d) => d.address === pos.address);
    const deskId = desk?.id ?? pos.address;
    const revealed = desk !== undefined && decryptedDeskIds.has(desk.id);
    const shortHandle = `${pos.netHandle.slice(0, 10)}...${pos.netHandle.slice(-6)}`;

    if (!revealed) {
      return {
        deskId,
        address: pos.address,
        label: pos.label,
        revealed: false,
        roleLabel: "ACL_SEALED",
        transferDisplay: `[Encrypted euint64 · ${shortHandle}]`,
        legVerifyDisplay: "ACL_SEALED",
        netHandle: pos.netHandle,
        settled: pos.settled,
      };
    }

    const roleLabel =
      pos.netAmount6 === 0n ? "FLAT" : pos.isCreditor ? "CREDITOR" : "DEBTOR";
    const sign = pos.isCreditor ? "+" : "-";
    let legVerifyDisplay: SettlementDeskView["legVerifyDisplay"];
    if (pos.netAmount6 === 0n) {
      legVerifyDisplay = "FLAT (0 due)";
    } else if (pos.isCreditor) {
      legVerifyDisplay = pos.settled ? "VERIFIED (paid == due)" : "PENDING";
    } else if (pos.legFundedOk) {
      legVerifyDisplay = "VERIFIED (paid == due)";
    } else {
      legVerifyDisplay = pos.settled ? "SILENT-0 DEFAULT" : "PENDING";
    }
    return {
      deskId,
      address: pos.address,
      label: pos.label,
      revealed: true,
      roleLabel,
      transferDisplay: `${sign}${formatMicroUsdt(pos.netAmount6)} cUSDT`,
      legVerifyDisplay,
      netHandle: pos.netHandle,
      settled: pos.settled,
    };
  });
}

export function buildEdgeDisclosureViews(
  desks: readonly DeskEntity[],
  rawEdges: readonly RawPayableEdge[],
  commitments: readonly EncryptedPayableCommitment[],
  singlePermitActive: boolean,
  activeDeskId: string,
  auditorViewerAddress: `0x${string}` | null = null,
): readonly EdgeDisclosureView[] {
  const activeDesk = desks.find((d) => d.id === activeDeskId);
  const viewerLower = auditorViewerAddress ? auditorViewerAddress.toLowerCase() : null;
  return commitments.map((c, idx) => {
    const raw = rawEdges[idx];
    const shortHandle = `${c.ciphertextHandle.slice(0, 10)}...${c.ciphertextHandle.slice(-6)}`;
    if (viewerLower !== null) {
      const hasGrant = c.disclosedAuditors.some((a) => a.toLowerCase() === viewerLower);
      return {
        index: c.index,
        debtorLabel: c.debtorLabel,
        creditorLabel: c.creditorLabel,
        debtor: c.debtor,
        creditor: c.creditor,
        ciphertextHandle: c.ciphertextHandle,
        disclosedAuditors: c.disclosedAuditors,
        accessStatus: hasGrant && raw ? "AUDITOR_GRANTED" : "ACL_SEALED",
        amountDisplay:
          hasGrant && raw
            ? `${formatMicroUsdt(raw.amount6)} cUSDT`
            : `[ACL_DENIED · ${shortHandle}]`,
      };
    }

    const isParty =
      singlePermitActive &&
      activeDesk !== undefined &&
      (c.debtor === activeDesk.address || c.creditor === activeDesk.address);
    return {
      index: c.index,
      debtorLabel: c.debtorLabel,
      creditorLabel: c.creditorLabel,
      debtor: c.debtor,
      creditor: c.creditor,
      ciphertextHandle: c.ciphertextHandle,
      disclosedAuditors: c.disclosedAuditors,
      accessStatus: isParty && raw ? "PARTY_UNLOCKED" : "ACL_SEALED",
      amountDisplay:
        isParty && raw
          ? `${formatMicroUsdt(raw.amount6)} cUSDT`
          : `[Encrypted euint64 · ${shortHandle}]`,
    };
  });
}
