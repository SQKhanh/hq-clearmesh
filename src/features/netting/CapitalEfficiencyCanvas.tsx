import { useEffect, useRef, useState } from "react";
import type { NetPositionRecord, ThemeMode } from "../../domain/types";
import { formatMicroUsdt } from "../../domain/bigintMath";

interface CapitalEfficiencyCanvasProps {
  readonly positions: readonly NetPositionRecord[];
  readonly grossVolume6: bigint;
  readonly netLiquidity6: bigint;
  readonly multiplier: number;
  readonly theme: ThemeMode;
}

export function CapitalEfficiencyCanvas({
  positions,
  grossVolume6,
  netLiquidity6,
  multiplier,
  theme,
}: CapitalEfficiencyCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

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

    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, width, height);

    const padL = 56;
    const padR = 20;
    const padT = 28;
    const padB = 38;
    const plotW = Math.max(80, width - padL - padR);
    const plotH = height - padT - padB;

    const rawMax = positions.reduce((acc, p) => {
      const gross = Number(p.inflow6 + p.outflow6) / 1_000_000;
      const net = Number(p.netAmount6) / 1_000_000;
      return Math.max(acc, gross, net);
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

    const groupW = plotW / Math.max(1, positions.length);
    const barW = Math.max(10, Math.min(28, groupW * 0.28));

    positions.forEach((p, idx) => {
      const centerX = padL + groupW * idx + groupW / 2;
      const grossNum = Number(p.inflow6 + p.outflow6) / 1_000_000;
      const netNum = Number(p.netAmount6) / 1_000_000;
      const grossH = (grossNum / maxVal) * plotH;
      const netH = (netNum / maxVal) * plotH;

      if (hoverIdx === idx) {
        ctx.fillStyle = isDark ? "rgba(20, 184, 166, 0.12)" : "rgba(15, 118, 110, 0.08)";
        ctx.fillRect(padL + groupW * idx + 4, padT, groupW - 8, plotH);
      }

      ctx.fillStyle = grossColor;
      ctx.fillRect(centerX - barW - 3, padT + plotH - grossH, barW, grossH);

      ctx.fillStyle = netColor;
      ctx.fillRect(centerX + 3, padT + plotH - netH, barW, netH);

      ctx.fillStyle = ink;
      ctx.textAlign = "center";
      ctx.fillText(p.label.split(" ")[1] ?? p.label, centerX, height - 14);
    });

    ctx.textAlign = "left";
    ctx.fillStyle = grossColor;
    ctx.fillRect(padL, 8, 10, 10);
    ctx.fillStyle = muted;
    ctx.fillText("Gross Bilateral Flow", padL + 15, 17);

    ctx.fillStyle = netColor;
    ctx.fillRect(padL + 145, 8, 10, 10);
    ctx.fillStyle = ink;
    ctx.fillText("Net Settlement", padL + 160, 17);
  }, [
    hoverIdx,
    positions,
    theme,
  ]);

  const hovered = hoverIdx !== null ? positions[hoverIdx] : undefined;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span style={{ color: "var(--cm-muted)" }}>
          Gross Volume:{" "}
          <strong className="tabular-num" style={{ color: "var(--cm-ink)" }}>
            {formatMicroUsdt(grossVolume6)} cUSDT
          </strong>{" "}
          vs Net Liquidity:{" "}
          <strong className="tabular-num" style={{ color: "var(--cm-accent)" }}>
            {formatMicroUsdt(netLiquidity6)} cUSDT
          </strong>
        </span>
        <span className="tabular-num font-semibold" style={{ color: "var(--cm-ok)" }}>
          {multiplier.toFixed(2)}x Capital Efficiency
        </span>
      </div>

      <canvas
        ref={canvasRef}
        aria-label="Capital efficiency gross vs net bar chart"
        className="h-60 w-full rounded border"
        style={{ borderColor: "var(--cm-border)" }}
        onMouseMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const x = e.clientX - rect.left - 56;
          const plotW = Math.max(80, rect.width - 76);
          if (x < 0 || x > plotW) {
            setHoverIdx(null);
            return;
          }
          const idx = Math.min(
            positions.length - 1,
            Math.max(0, Math.floor((x / plotW) * positions.length)),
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
          <span>
            Inflow+Outflow: {formatMicroUsdt(hovered.inflow6 + hovered.outflow6)} cUSDT | Net:{" "}
            {formatMicroUsdt(hovered.netAmount6)} cUSDT
          </span>
        </div>
      )}
    </div>
  );
}
