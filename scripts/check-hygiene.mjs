import { readFileSync, readdirSync } from "node:fs";
import { extname, join, relative } from "node:path";

const ROOT = process.cwd();
const TARGET_DIRS = [
  "src",
  "contracts",
];
const EXTS = new Set([
  ".ts",
  ".tsx",
  ".sol",
  ".css",
]);

function walkFiles(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, out);
    } else if (EXTS.has(extname(entry.name))) {
      out.push(full);
    }
  }
  return out;
}

const files = TARGET_DIRS.flatMap((dir) => {
  try {
    return walkFiles(join(ROOT, dir));
  } catch {
    return [];
  }
});

const allCheckFiles = [
  ...files,
  join(ROOT, "vite.config.ts"),
];

let errors = 0;
let over160Count = 0;

for (const file of allCheckFiles) {
  let content;
  try {
    content = readFileSync(file, "utf8");
  } catch {
    continue;
  }
  const rel = relative(ROOT, file).replace(/\\/g, "/");
  const lines = content.split(/\r?\n/);

  if (
    (rel.startsWith("src/") || rel.startsWith("contracts/")) &&
    lines.length > 300
  ) {
    console.error(`[LOC] ${rel}: ${lines.length} lines exceeds 300 LOC`);
    errors++;
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    const lineNo = i + 1;

    if (line.length > 160) {
      over160Count++;
      if (!line.includes("Content-Security-Policy") && !line.includes("CSP_HEADER")) {
        console.error(`[OVER160] ${rel}:${lineNo} (${line.length} chars)`);
        errors++;
      }
    }

    const trimmed = line.trim();
    if (trimmed.startsWith("//") || trimmed.startsWith("*")) {
      continue;
    }

    if (
      rel.startsWith("src/") &&
      !rel.endsWith("storageAdapter.ts") &&
      /\b(localStorage|sessionStorage)\b/.test(line)
    ) {
      console.error(`[STORAGE] ${rel}:${lineNo} raw storage outside storageAdapter.ts`);
      errors++;
    }

    if (/@zama-fhe\/relayer-sdk/.test(line)) {
      console.error(`[SDK_TRAP] ${rel}:${lineNo} deprecated @zama-fhe/relayer-sdk`);
      errors++;
    }

    if (rel.startsWith("contracts/") && /ZamaEthereumConfig/.test(line)) {
      console.error(`[ZAMA_TRAP] ${rel}:${lineNo} forbidden ZamaEthereumConfig`);
      errors++;
    }

    if (/\{[^}]*,\s*[a-zA-Z0-9_]+\s*:/.test(trimmed) && trimmed.includes(":")) {
      const colonMatches = trimmed.match(/\b[a-zA-Z0-9_]+\s*:/g);
      if (colonMatches && colonMatches.length >= 2 && !trimmed.startsWith("const CSP")) {
        console.error(`[PAIRED_FIELDS] ${rel}:${lineNo}: ${trimmed}`);
        errors++;
      }
    }

    if (
      !trimmed.startsWith("for (") &&
      !trimmed.startsWith("for(") &&
      !line.includes("CSP_HEADER")
    ) {
      const semiCount = (trimmed.replace(/["'`][^"'`]*["'`]/g, "").match(/;/g) || []).length;
      if (semiCount >= 2) {
        console.error(`[PAIRED_STMTS] ${rel}:${lineNo}: ${trimmed}`);
        errors++;
      }
    }
  }
}

if (over160Count > 1) {
  console.error(`[OVER160_LIMIT] Found ${over160Count} lines > 160 chars (max 1 [CSP])`);
  errors++;
}

if (errors > 0) {
  console.error(`Hygiene check failed with ${errors} issue(s).`);
  process.exit(1);
}

console.info(`Hygiene OK: ${files.length} source/contract files checked, over160=${over160Count}`);
