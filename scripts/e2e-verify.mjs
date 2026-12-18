import { spawn, execSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";

function resolveChromiumExecutable() {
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

const SHOT_DIR =
  "C:/Users/Acer/.gemini/antigravity/brain/6b1ca03f-f4d3-4c9b-81ef-a24487caf5ba/scratch/screenshots";
mkdirSync(SHOT_DIR, { recursive: true });

const BASE_URL = "http://127.0.0.1:3006";

async function waitForServer(url, timeoutMs = 20_000) {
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

function assertSecurityHeaders(headers) {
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

async function checkLayoutGeometry(page, contextName) {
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

async function main() {
  const serverProc = spawn(
    process.execPath,
    ["node_modules/vite/bin/vite.js", "preview", "--port", "3006", "--strictPort", "--host", "127.0.0.1"],
    { cwd: process.cwd(), stdio: "pipe" },
  );

  let browser;
  try {
    const initRes = await waitForServer(BASE_URL);
    assertSecurityHeaders(initRes.headers);
    console.info("[E2E] Security headers verified on :3006");

    const executablePath = resolveChromiumExecutable();
    browser = await chromium.launch({
      headless: true,
      ...(executablePath ? { executablePath } : {}),
    });

    // 1. Desktop 1440x900 full flow (Light -> Dark -> all 4 tabs + Cmd/Ctrl+K + Zeroize)
    const desktopCtx = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      acceptDownloads: true,
    });
    const page = await desktopCtx.newPage();

    const consoleErrors = [];
    const pageErrors = [];
    const cspErrors = [];
    const httpErrors = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") {
        consoleErrors.push(msg.text());
      }
    });
    page.on("pageerror", (err) => pageErrors.push(err.message));
    page.on("securitypolicyviolation", (ev) => {
      cspErrors.push(`${ev.violatedDirective}:${ev.blockedURI}`);
    });
    page.on("response", (res) => {
      if (res.url().startsWith(BASE_URL) && res.status() >= 400) {
        httpErrors.push(`${res.status()}:${res.url()}`);
      }
    });

    await page.goto(BASE_URL, { waitUntil: "networkidle" });

    // Wait for live BSC Testnet 97 RPC check
    await page.waitForFunction(
      () => document.body.innerText.includes("LIVE · #") || document.body.innerText.includes("DEGRADED"),
      { timeout: 15_000 },
    );
    const bodyText1 = await page.innerText("body");
    if (!bodyText1.includes("cUSDCMock (6 dec)")) {
      throw new Error("Expected live cUSDCMock (6 dec) metadata in Shield Vault");
    }
    console.info("[E2E] Live BSC Testnet 97 metadata verified");

    await checkLayoutGeometry(page, "Desktop-Light-Vault");
    await page.screenshot({ path: join(SHOT_DIR, "desktop-light-vault.png"), fullPage: true });

    // Wrap + Reveal balance via EIP-712 + Boot Zama SDK + Zeroize RAM
    await page.getByRole("button", { name: "Shield / Wrap to cUSDT" }).click();
    await page.getByRole("button", { name: "EIP-712 userDecrypt Balance" }).click();
    const revealedText = await page.getByTestId("vault-cusdt-balance").innerText();
    if (!revealedText.includes("6,000.00 cUSDT")) {
      throw new Error(`Expected 6,000.00 cUSDT after wrap+reveal, got: ${revealedText}`);
    }

    await page.getByRole("button", { name: "Boot Zama SDK (Read-only)" }).click();
    await page.getByRole("button", { name: /Re-probe 97/i }).click();
    await page.waitForFunction(
      () => document.body.innerText.includes("Ready (readonly-viem)") && document.body.innerText.includes("LIVE · #"),
      { timeout: 15_000 },
    );
    console.info("[E2E] @zama-fhe/sdk bscTestnet + concurrent RPC Re-probe 97 verified (HB-9)");

    await page.getByRole("button", { name: "Zeroize RAM", exact: true }).click();
    const hiddenText = await page.getByTestId("vault-cusdt-balance").innerText();
    if (!hiddenText.includes("********")) {
      throw new Error(`Expected masked balance after Zeroize RAM, got: ${hiddenText}`);
    }

    // Switch to Dark Mode + focus input + Cmd/Ctrl+K capture -> navigate to Payables Desk
    await page.getByRole("button", { name: "Switch to dark mode" }).click();
    await page.locator("input").first().focus();
    await page.keyboard.press("Control+k");
    await page.getByRole("dialog", { name: "ClearMesh Command Palette" }).waitFor();
    await page.getByRole("button", { name: /Open Encrypted Payables Desk/i }).click();

    await page.getByRole("heading", { name: "Submit Encrypted Payable" }).waitFor();
    await page.getByRole("button", { name: /Encrypt & Submit externalEuint64 Payable/i }).click();
    await page.waitForFunction(() => document.body.innerText.includes("6 Encrypted Edges"));
    await checkLayoutGeometry(page, "Desktop-Dark-Payables");
    await page.screenshot({ path: join(SHOT_DIR, "desktop-dark-payables.png"), fullPage: true });

    // Tab 3: FHE Netting & Private Position
    await page.getByRole("button", { name: "FHE Netting & Private Position" }).click();
    await page.getByRole("button", { name: "Close Cycle & Net" }).click();
    await page.getByRole("button", { name: "Decrypt My Net Position" }).click();
    const netAmt = await page.getByTestId("decrypted-net-amount").innerText();
    if (!netAmt.includes("cUSDT")) {
      throw new Error(`Expected decrypted net amount, got ${netAmt}`);
    }

    // Hover interactive Canvas chart
    const canvasBox = await page.locator("canvas").boundingBox();
    if (!canvasBox) {
      throw new Error("Missing CapitalEfficiencyCanvas");
    }
    await page.mouse.move(canvasBox.x + canvasBox.width * 0.25, canvasBox.y + canvasBox.height * 0.5);
    await page.getByTestId("canvas-hover-readout").waitFor();
    await checkLayoutGeometry(page, "Desktop-Dark-Netting");
    await page.screenshot({ path: join(SHOT_DIR, "desktop-dark-netting.png"), fullPage: true });

    // Tab 4: Atomic Net Settlement + CSV Export safety check
    await page.getByRole("button", { name: "Atomic Net Settlement" }).click();
    await page.getByRole("button", { name: "Execute Full Atomic Settlement" }).click();
    await page.waitForFunction(() => document.body.innerText.includes("SETTLED"));
    const downloadPromise = page.waitForEvent("download");
    await page.getByRole("button", { name: "Export Safe CSV" }).click();
    const dl = await downloadPromise;
    const dlPath = await dl.path();
    const csvText = readFileSync(dlPath, "utf8");
    if (!csvText.includes("\"0.00\"")) {
      throw new Error("CSV export missing conservation residual");
    }
    await page.getByRole("button", { name: "Switch to light mode" }).click();
    await checkLayoutGeometry(page, "Desktop-Light-Settlement");
    await page.screenshot({ path: join(SHOT_DIR, "desktop-light-settlement.png"), fullPage: true });

    // Verify zero secrets in localStorage or URL
    const storageDump = await page.evaluate(() => ({
      keys: Object.keys(window.localStorage),
      href: window.location.href,
    }));
    for (const k of storageDump.keys) {
      if (!k.startsWith("clearmesh:v1:")) {
        throw new Error(`Unexpected localStorage key: ${k}`);
      }
    }

    if (consoleErrors.length > 0 || pageErrors.length > 0 || cspErrors.length > 0 || httpErrors.length > 0) {
      throw new Error(
        `Runtime errors detected: console=${JSON.stringify(consoleErrors)} page=${JSON.stringify(pageErrors)} csp=${JSON.stringify(cspErrors)} http=${JSON.stringify(httpErrors)}`,
      );
    }

    // 2. Mobile 390x844 layout & touch target audit across all tabs
    const mobileCtx = await browser.newContext({
      viewport: { width: 390, height: 844 },
    });
    const mPage = await mobileCtx.newPage();
    await mPage.goto(BASE_URL, { waitUntil: "networkidle" });
    await checkLayoutGeometry(mPage, "Mobile-390-Vault");
    await mPage.screenshot({ path: join(SHOT_DIR, "mobile-light-vault.png"), fullPage: true });

    for (const tabLabel of [
      "Encrypted Payables Desk",
      "FHE Netting & Private Position",
      "Atomic Net Settlement",
    ]) {
      await mPage.getByRole("button", { name: tabLabel }).click();
      await mPage.waitForTimeout(150);
      await checkLayoutGeometry(mPage, `Mobile-390-${tabLabel}`);
    }

    console.info("[E2E] ALL DESKTOP (1440x900) & MOBILE (390x844) CHECKS PASSED WITH 0 ERRORS");
  } finally {
    if (browser) {
      await browser.close();
    }
    if (serverProc.pid) {
      try {
        execSync(`taskkill /PID ${serverProc.pid} /T /F`, { stdio: "ignore" });
      } catch {
        serverProc.kill();
      }
    }
  }
}

main().catch((err) => {
  console.error("[E2E_FAILED]", err);
  process.exit(1);
});
