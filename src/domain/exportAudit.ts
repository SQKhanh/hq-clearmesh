import type { AuditCertificate } from "../domain/types";

const FORMULA_TRIGGER_CHARS = new Set([
  "=",
  "+",
  "-",
  "@",
  "\t",
  "\r",
  "\v",
  "\f",
]);
const FORBIDDEN_PROTO_KEYS = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);

function isUnicodeOrControlPad(code: number): boolean {
  return (
    code <= 0x0020 ||
    (code >= 0x007f && code <= 0x00a0) ||
    code === 0x00ad ||
    (code >= 0x2000 && code <= 0x200f) ||
    (code >= 0x2028 && code <= 0x202f) ||
    code === 0x205f ||
    (code >= 0x2060 && code <= 0x206f) ||
    code === 0x3000 ||
    code === 0xfeff
  );
}

function isIgnorableLeadingPad(ch: string, code: number): boolean {
  return ch === " " || isUnicodeOrControlPad(code);
}

function hasLeadingFormulaTrigger(raw: string): boolean {
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]!;
    const code = ch.charCodeAt(0);
    if (FORMULA_TRIGGER_CHARS.has(ch)) {
      return true;
    }
    if (isIgnorableLeadingPad(ch, code)) {
      continue;
    }
    return false;
  }
  return false;
}

function stripControlChars(raw: string): string {
  let out = "";
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]!;
    const code = ch.charCodeAt(0);
    if (ch === "\t" || ch === "\r" || ch === "\n" || code === 0x0b || code === 0x0c) {
      out += " ";
    } else if (code !== 0x0020 && isUnicodeOrControlPad(code)) {
      continue;
    } else {
      out += ch;
    }
  }
  return out;
}

export function sanitizeCsvCell(raw: string): string {
  const triggeredRaw = hasLeadingFormulaTrigger(raw);
  const cleaned = stripControlChars(raw);
  const safe = triggeredRaw || hasLeadingFormulaTrigger(cleaned) ? `'${cleaned}` : cleaned;
  const escapedQuotes = safe.replace(/"/g, "\"\"");
  return `"${escapedQuotes}"`;
}

export function escapeMarkdownCell(raw: string): string {
  return stripControlChars(raw)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/`/g, "\\`")
    .replace(/\|/g, "\\|")
    .replace(/\[/g, "\\[")
    .replace(/\]/g, "\\]");
}

export function buildCertificateCsv(cert: AuditCertificate): string {
  const header = [
    "cycle_id",
    "status",
    "entity_label",
    "address",
    "net_handle",
    "role",
    "net_amount_cusdt",
    "settled",
    "gross_volume_cusdt",
    "net_liquidity_cusdt",
    "residual_cusdt",
    "efficiency_multiplier",
    "acl_violations",
  ]
    .map(sanitizeCsvCell)
    .join(",");

  const rows = cert.entities.map((e) =>
    [
      String(cert.cycleId),
      cert.cycleStatus,
      e.label,
      e.address,
      e.netHandle,
      e.role,
      e.netAmountUsdt,
      e.settled ? "YES" : "NO",
      cert.grossVolumeUsdt,
      cert.netLiquidityUsdt,
      cert.conservationResidualUsdt,
      cert.capitalEfficiencyMultiplier,
      String(cert.aclViolations),
    ]
      .map(sanitizeCsvCell)
      .join(","),
  );

  return [
    header,
    ...rows,
  ].join("\n");
}

export function buildCertificateMarkdown(cert: AuditCertificate): string {
  const lines = [
    `# ClearMesh Clearing Certificate (Cycle #${cert.cycleId})`,
    "",
    `- **Network:** ${escapeMarkdownCell(cert.network)}`,
    `- **Status:** ${escapeMarkdownCell(cert.cycleStatus)}`,
    `- **Clearinghouse:** \`${escapeMarkdownCell(cert.clearinghouseAddress)}\``,
    `- **ERC-7984 Token:** \`${escapeMarkdownCell(cert.confidentialTokenAddress)}\``,
    `- **Gross Volume:** ${escapeMarkdownCell(cert.grossVolumeUsdt)} cUSDT`,
    `- **Net Liquidity:** ${escapeMarkdownCell(cert.netLiquidityUsdt)} cUSDT`,
    `- **Conservation Residual:** ${escapeMarkdownCell(cert.conservationResidualUsdt)} cUSDT`,
    `- **Capital Efficiency:** ${escapeMarkdownCell(cert.capitalEfficiencyMultiplier)}x`,
    `- **ACL Violations / Public Leaks:** ${cert.aclViolations} / ${cert.publicLeakCount}`,
    "",
    "| Entity | Address | Net Handle | Role | Net Amount (cUSDT) | Settled |",
    "|---|---|---|---|---|---|",
    ...cert.entities.map((e) => {
      const cells = [
        escapeMarkdownCell(e.label),
        `\`${escapeMarkdownCell(e.address)}\``,
        `\`${escapeMarkdownCell(e.netHandle)}\``,
        escapeMarkdownCell(e.role),
        escapeMarkdownCell(e.netAmountUsdt),
        e.settled ? "YES" : "NO",
      ];
      return `| ${cells.join(" | ")} |`;
    }),
  ];
  return lines.join("\n");
}

function assertNoForbiddenKeys(obj: unknown): void {
  if (typeof obj !== "object" || obj === null) {
    return;
  }
  if (Array.isArray(obj)) {
    for (const item of obj) {
      assertNoForbiddenKeys(item);
    }
    return;
  }
  for (const key of Object.keys(obj)) {
    if (FORBIDDEN_PROTO_KEYS.has(key)) {
      throw new Error(`Forbidden prototype pollution key: ${key}`);
    }
    const val = (obj as Record<string, unknown>)[key];
    assertNoForbiddenKeys(val);
  }
}

export function buildCertificateJson(cert: AuditCertificate): string {
  assertNoForbiddenKeys(cert);
  return JSON.stringify(cert, null, 2);
}

export function parseCertificateJsonSafe(raw: string): AuditCertificate {
  const parsed: unknown = JSON.parse(raw, (key, value: unknown) => {
    if (FORBIDDEN_PROTO_KEYS.has(key)) {
      throw new Error(`Forbidden key in JSON payload: ${key}`);
    }
    return value;
  });
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error("Certificate payload must be a JSON object");
  }
  const rec = parsed as Record<string, unknown>;
  if (rec["protocol"] !== "ClearMesh" || !Array.isArray(rec["entities"])) {
    throw new Error("Invalid ClearMesh certificate schema");
  }
  return parsed as AuditCertificate;
}
