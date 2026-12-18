import { Download, Printer, RotateCcw } from "lucide-react";
import {
  buildCertificateCsv,
  buildCertificateJson,
  buildCertificateMarkdown,
} from "../../domain/exportAudit";
import type { AuditCertificate } from "../../domain/types";

interface ExportCertificateBarProps {
  readonly buildCertificate: () => AuditCertificate;
  readonly onResetCycle: () => void;
}

function downloadTextFile(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

export function ExportCertificateBar({
  buildCertificate,
  onResetCycle,
}: ExportCertificateBarProps) {
  return (
    <div className="cm-border no-print flex flex-wrap gap-2 border-t pt-4">
      <button
        type="button"
        onClick={() => {
          const cert = buildCertificate();
          downloadTextFile(
            `clearmesh-cycle-${cert.cycleId}.json`,
            buildCertificateJson(cert),
            "application/json;charset=utf-8",
          );
        }}
        className="cm-btn-ghost inline-flex items-center gap-1.5 px-3 text-xs font-medium"
      >
        <Download className="h-4 w-4" />
        <span>Export JSON</span>
      </button>
      <button
        type="button"
        onClick={() => {
          const cert = buildCertificate();
          downloadTextFile(
            `clearmesh-cycle-${cert.cycleId}.csv`,
            buildCertificateCsv(cert),
            "text/csv;charset=utf-8",
          );
        }}
        className="cm-btn-ghost inline-flex items-center gap-1.5 px-3 text-xs font-medium"
      >
        <Download className="h-4 w-4" />
        <span>Export Safe CSV</span>
      </button>
      <button
        type="button"
        onClick={() => {
          const cert = buildCertificate();
          downloadTextFile(
            `clearmesh-cycle-${cert.cycleId}.md`,
            buildCertificateMarkdown(cert),
            "text/markdown;charset=utf-8",
          );
        }}
        className="cm-btn-ghost inline-flex items-center gap-1.5 px-3 text-xs font-medium"
      >
        <Download className="h-4 w-4" />
        <span>Export Markdown</span>
      </button>
      <button
        type="button"
        onClick={() => window.print()}
        className="cm-btn-ghost inline-flex items-center gap-1.5 px-3 text-xs font-medium"
      >
        <Printer className="h-4 w-4" />
        <span>Print / PDF</span>
      </button>
      <button
        type="button"
        onClick={onResetCycle}
        className="cm-btn-ghost ml-auto inline-flex items-center gap-1.5 px-3 text-xs font-medium"
      >
        <RotateCcw className="h-4 w-4" />
        <span>New Cycle</span>
      </button>
    </div>
  );
}
