import { useEffect, useMemo, useRef, useState } from "react";
import { buildCanvasDeskViews } from "../../domain/confidentialView";
import { formatMicroUsdt } from "../../domain/bigintMath";
import type { DeskEntity, NetPositionRecord, ThemeMode } from "../../domain/types";

interface CapitalEfficiencyCanvasProps {
  readonly desks: readonly DeskEntity[];
  readonly positions: readonly NetPositionRecord[];
  readonly decryptedDeskIds: ReadonlySet<string>;
  readonly grossVolume6: bigint;
  readonly netLiquidity6: bigint;
  readonly multiplier: number;
  readonly theme: ThemeMode;
}

export function CapitalEfficiencyCanvas({
  desks,
  positions,
  decryptedDeskIds,
  grossVolume6,
  netLiquidity6,
  multiplier,
  theme,
}: CapitalEfficiencyCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const views = useMemo(
    () => buildCanvasDeskViews(desks, positions, decryptedDeskIds),
    [
      desks,
      positions,
      decryptedDeskIds,
    ],
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return;
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      return;
    }

    const dpr = Math.max(1, window.devicePixelRatio || 1);
    const width = canvas.clientWidth || 540;
    const height = 240;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const isDark = theme === "dark";
    const bg = isDark ? "#121823" : "#ffffff";
    const grid = isDark ? "#283448" : "#d4dce6";
    const ink = isDark ? "#f1f5f9" : "#0f172a";
    const muted = isDark ? "#94a3b8" : "#475569";
    const grossColor = isDark ? "#64748b" : "#94a3b8";
    const netColor = isDark ? "#14b8a6" : "#0f766e";
    const sealedStroke = isDark ? "#475569" : "#94a3b8";
    const sealedFill = isDark ? "rgba(71, 85, 105, 0.25)" : "rgba(148, 163, 184, 0.22)";

    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, width, height);

    const padL = 56;
    const padR = 20;
    const padT = 28;
    const padB = 38;
    const plotW = Math.max(80, width - padL - padR);
    const plotH = height - padT - padB;

    const rawMax = views.reduce((acc, v) => {
      if (!v.revealed || v.grossNum === null || v.netNum === null) {
        return acc;
      }
      return Math.max(acc, v.grossNum, v.netNum);
    }, 1_000);
    const maxVal = Math.max(5_000, Math.ceil(rawMax / 5_000) * 5_000);

    ctx.strokeStyle = grid;
    ctx.lineWidth = 1;
    ctx.font = "11px Segoe UI, system-ui, sans-serif";
    ctx.fillStyle = muted;

    for (let step = 0; step <= 4; step++) {
      const y = padT + (plotH * step) / 4;
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(padL + plotW, y);
      ctx.stroke();

      const labelVal = Math.round(maxVal * (1 - step / 4));
      ctx.textAlign = "right";
      ctx.fillText(`$${labelVal.toLocaleString("en-US")}`, padL - 8, y + 4);
    }

    const groupW = plotW / Math.max(1, views.length);
    const barW = Math.max(10, Math.min(28, groupW * 0.28));

    views.forEach((v, idx) => {
      const centerX = padL + groupW * idx + groupW / 2;

      if (hoverIdx === idx) {
        ctx.fillStyle = isDark ? "rgba(20, 184, 166, 0.12)" : "rgba(15, 118, 110, 0.08)";
        ctx.fillRect(padL + groupW * idx + 4, padT, groupW - 8, plotH);
      }

      if (v.revealed && v.grossNum !== null && v.netNum !== null) {
        const grossH = (v.grossNum / maxVal) * plotH;
        const netH = (v.netNum / maxVal) * plotH;

        ctx.fillStyle = grossColor;
        ctx.fillRect(centerX - barW - 3, padT + plotH - grossH, barW, grossH);

        ctx.fillStyle = netColor;
        ctx.fillRect(centerX + 3, padT + plotH - netH, barW, netH);
      } else {
        const sealedGrossH = Math.round(plotH * 0.34);
        const sealedNetH = Math.round(plotH * 0.2);
        ctx.save();
        ctx.fillStyle = sealedFill;
        ctx.strokeStyle = sealedStroke;
        ctx.setLineDash([4, 3]);
        ctx.fillRect(centerX - barW - 3, padT + plotH - sealedGrossH, barW, sealedGrossH);
        ctx.strokeRect(centerX - barW - 3, padT + plotH - sealedGrossH, barW, sealedGrossH);
        ctx.fillRect(centerX + 3, padT + plotH - sealedNetH, barW, sealedNetH);
        ctx.strokeRect(centerX + 3, padT + plotH - sealedNetH, barW, sealedNetH);
        ctx.setLineDash([]);
        ctx.fillStyle = muted;
        ctx.textAlign = "center";
        ctx.fillText("SEALED", centerX, padT + plotH - sealedGrossH - 6);
        ctx.restore();
      }

      ctx.fillStyle = ink;
      ctx.textAlign = "center";
      ctx.fillText(v.shortLabel, centerX, height - 14);
    });

    ctx.textAlign = "left";
    ctx.fillStyle = grossColor;
    ctx.fillRect(padL, 8, 10, 10);
    ctx.fillStyle = muted;
    ctx.fillText("Gross Flow (Revealed)", padL + 15, 17);

    ctx.fillStyle = netColor;
    ctx.fillRect(padL + 155, 8, 10, 10);
    ctx.fillStyle = ink;
    ctx.fillText("Net Settlement", padL + 170, 17);
  }, [
    hoverIdx,
    theme,
    views,
  ]);

  const hovered = hoverIdx !== null ? views[hoverIdx] : undefined;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="cm-muted">
          Gross Volume:{" "}
          <strong className="cm-ink tabular-num">{formatMicroUsdt(grossVolume6)} cUSDT</strong> vs
          Net Liquidity:{" "}
          <strong className="cm-accent tabular-num">{formatMicroUsdt(netLiquidity6)} cUSDT</strong>
        </span>
        <span className="cm-ok tabular-num font-semibold">
          {multiplier.toFixed(2)}x Capital Efficiency
        </span>
      </div>

      <canvas
        ref={canvasRef}
        aria-label="Capital efficiency gross vs net bar chart"
        className="cm-border h-60 w-full rounded border"
        onMouseMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const x = e.clientX - rect.left - 56;
          const plotW = Math.max(80, rect.width - 76);
          if (x < 0 || x > plotW) {
            setHoverIdx(null);
            return;
          }
          const idx = Math.min(
            views.length - 1,
            Math.max(0, Math.floor((x / plotW) * views.length)),
          );
          setHoverIdx(idx);
        }}
        onMouseLeave={() => setHoverIdx(null)}
      />

      {hovered && (
        <div
          className="cm-subpanel flex flex-wrap justify-between gap-2 px-3 py-2 text-xs tabular-num"
          data-testid="canvas-hover-readout"
        >
          <span className="font-medium">{hovered.label}</span>
          {hovered.revealed ? (
            <span>
              Inflow+Outflow: {hovered.grossFlowUsdt} cUSDT | Net: {hovered.netAmountUsdt} cUSDT
            </span>
          ) : (
            <span className="hash-code cm-muted">
              ACL_SEALED (EIP-712 userDecrypt required · handle{" "}
              {hovered.netHandle.slice(0, 10)}...{hovered.netHandle.slice(-6)})
            </span>
          )}
        </div>
      )}
    </div>
  );
}
