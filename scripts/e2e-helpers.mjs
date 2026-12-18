import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

export function resolveChromiumExecutable() {
  const localAppData = process.env.LOCALAPPDATA;
  if (!localAppData) {
    return undefined;
  }
  const base = join(localAppData, "ms-playwright");
  if (!existsSync(base)) {
    return undefined;
  }
  const dirs = readdirSync(base).filter((d) => d.startsWith("chromium_headless_shell-")).sort();
  const latest = dirs.at(-1);
  if (latest) {
    const exe = join(base, latest, "chrome-headless-shell-win64", "chrome-headless-shell.exe");
    if (existsSync(exe)) {
      return exe;
    }
  }
  return undefined;
}

export async function waitForServer(url, timeoutMs = 20_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) {
        return res;
      }
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Preview server did not start within ${timeoutMs}ms`);
}

export function assertSecurityHeaders(headers) {
  const csp = headers.get("content-security-policy") ?? "";
  const xfo = headers.get("x-frame-options") ?? "";
  const xcto = headers.get("x-content-type-options") ?? "";
  const refPol = headers.get("referrer-policy") ?? "";
  const permPol = headers.get("permissions-policy") ?? "";
  if (!csp.includes("worker-src 'self' blob:") || !csp.includes("'wasm-unsafe-eval'")) {
    throw new Error(`CSP missing worker-src blob or wasm-unsafe-eval: ${csp}`);
  }
  if (csp.includes("'unsafe-eval'") || csp.includes("'unsafe-inline'")) {
    throw new Error(`CSP forbids unsafe-eval and unsafe-inline: ${csp}`);
  }
  if (/connect-src[^;]*\*/.test(csp) || !csp.includes("frame-ancestors 'none'")) {
    throw new Error(`CSP connect-src wildcard or missing frame-ancestors: ${csp}`);
  }
  if (xfo !== "DENY" || xcto !== "nosniff" || refPol !== "no-referrer" || !permPol) {
    throw new Error(`Missing hardening headers: xfo=${xfo}, xcto=${xcto}, ref=${refPol}`);
  }
}

export async function checkLayoutGeometry(page, contextName) {
  const metrics = await page.evaluate(() => {
    const docOverflow =
      document.documentElement.scrollWidth > document.documentElement.clientWidth;
    const interactive = Array.from(
      document.querySelectorAll("button, a, input, select"),
    ).filter((el) => {
      const style = window.getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      return style.display !== "none" && style.visibility !== "hidden" && rect.width > 0;
    });
    const tinyControls = interactive
      .filter((el) => el.getBoundingClientRect().height < 43.5)
      .map((el) => `${el.tagName}:${el.textContent?.trim() ?? ""}:${el.getBoundingClientRect().height}`);
    return {
      docOverflow,
      scrollW: document.documentElement.scrollWidth,
      clientW: document.documentElement.clientWidth,
      tinyControls,
    };
  });

  if (metrics.docOverflow) {
    throw new Error(`[${contextName}] Horizontal overflow: ${metrics.scrollW} > ${metrics.clientW}`);
  }
  if (metrics.tinyControls.length > 0) {
    throw new Error(`[${contextName}] Controls <44px: ${metrics.tinyControls.join(", ")}`);
  }
}

export async function checkAclMatrixFit(page) {
  const fit = await page.evaluate(() => {
    const ths = Array.from(document.querySelectorAll("table th"));
    const deltaTh = ths.find((el) => el.textContent?.trim() === "Delta");
    if (!deltaTh) {
      return { ok: false, reason: "Missing Delta header column" };
    }
    const sec = deltaTh.closest("section");
    if (!sec) {
      return { ok: false, reason: "Missing parent section" };
    }
    const deltaRect = deltaTh.getBoundingClientRect();
    const secRect = sec.getBoundingClientRect();
    return {
      ok: deltaRect.right <= secRect.right - 2 && deltaRect.height <= 34,
      deltaRight: deltaRect.right,
      secRight: secRect.right,
      deltaHeight: deltaRect.height,
    };
  });
  if (!fit.ok) {
    throw new Error(`[Mobile ACL Matrix] Delta column clipped or wrapped: ${JSON.stringify(fit)}`);
  }
}
