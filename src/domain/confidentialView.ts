import { formatMicroUsdt } from "./bigintMath";
import type { DeskEntity, NetPositionRecord } from "./types";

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
  readonly netHandle: `0x${string}`;
  readonly settled: boolean;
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
        netHandle: pos.netHandle,
        settled: pos.settled,
      };
    }

    const roleLabel =
      pos.netAmount6 === 0n ? "FLAT" : pos.isCreditor ? "CREDITOR" : "DEBTOR";
    const sign = pos.isCreditor ? "+" : "-";
    return {
      deskId,
      address: pos.address,
      label: pos.label,
      revealed: true,
      roleLabel,
      transferDisplay: `${sign}${formatMicroUsdt(pos.netAmount6)} cUSDT`,
      netHandle: pos.netHandle,
      settled: pos.settled,
    };
  });
}
