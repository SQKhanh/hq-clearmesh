import { spawn, execSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";
import {
  assertSecurityHeaders,
  checkAclMatrixFit,
  checkLayoutGeometry,
  resolveChromiumExecutable,
  waitForServer,
} from "./e2e-helpers.mjs";

const SHOT_DIR =
  "C:/Users/Acer/.gemini/antigravity/brain/6b1ca03f-f4d3-4c9b-81ef-a24487caf5ba/scratch/screenshots";
mkdirSync(SHOT_DIR, { recursive: true });

const BASE_URL = "http://127.0.0.1:3006";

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
    await page.waitForFunction(
      () => document.body.innerText.includes("LIVE · #") || document.body.innerText.includes("DEGRADED"),
      { timeout: 15_000 },
    );
    const bodyText1 = await page.innerText("body");
    if (!bodyText1.includes("cUSDCMock (6 dec)") || !bodyText1.includes("Verified (1 pair)")) {
      throw new Error("Expected live cUSDCMock (6 dec) and Verified (1 pair) in Shield Vault");
    }
    if (bodyText1.includes("0x7F3a")) {
      throw new Error("Forbidden fake preview address detected in UI");
    }
    console.info("[E2E] Live BSC Testnet 97 metadata & singular '1 pair' grammar verified");

    await checkLayoutGeometry(page, "Desktop-Light-Vault");
    await page.screenshot({ path: join(SHOT_DIR, "desktop-light-vault.png"), fullPage: true });

    await page.getByRole("button", { name: "Shield / Wrap to cUSDT" }).click();
    await page.getByRole("button", { name: "Local Session Decrypt" }).click();
    const revealedText = await page.getByTestId("vault-cusdt-balance").innerText();
    if (!revealedText.includes("6,000.00 cUSDT")) {
      throw new Error(`Expected 6,000.00 cUSDT after wrap+reveal, got: ${revealedText}`);
    }

    await page.getByRole("button", { name: "Connect Wallet (EIP-1193)" }).click();
    const walletAlert = await page.getByRole("alert").innerText();
    if (!walletAlert.includes("No EIP-1193 wallet provider detected")) {
      throw new Error(`Expected explicit missing wallet alert (HB-18), got: ${walletAlert}`);
    }
    await page.getByRole("button", { name: "Dismiss" }).click();

    await page.getByRole("button", { name: "Boot Zama SDK (Read-only)" }).click();
    await page.getByRole("button", { name: /Re-probe 97/i }).click();
    await page.waitForFunction(
      () => document.body.innerText.includes("Ready (readonly-viem)") && document.body.innerText.includes("LIVE · #"),
      { timeout: 20_000 },
    );
    console.info("[E2E] @zama-fhe/sdk bscTestnet + concurrent RPC Re-probe 97 verified (HB-9)");

    await page.getByRole("button", { name: "Zeroize RAM", exact: true }).click();
    const hiddenText = await page.getByTestId("vault-cusdt-balance").innerText();
    if (!hiddenText.includes("********")) {
      throw new Error(`Expected masked balance after Zeroize RAM, got: ${hiddenText}`);
    }

    await page.getByRole("button", { name: "Switch to dark mode" }).click();
    await page.locator("input").first().focus();
    await page.keyboard.press("Control+k");
    await page.getByRole("dialog", { name: "ClearMesh Command Palette" }).waitFor();
    await page.getByRole("button", { name: /Open Encrypted Payables Desk/i }).click();

    await page.getByRole("heading", { name: "Submit Encrypted Payable" }).waitFor();
    await page.getByRole("button", { name: /Encrypt & Submit externalEuint64 Payable/i }).click();
    await page.waitForFunction(() => document.body.innerText.includes("6 Encrypted Edges"), {
      timeout: 30_000,
    });
    const proofText = await page.getByTestId("latest-edge-proof-box").innerText();
    if (!proofText.includes("Calldata submitEncryptedPayable: 0x")) {
      throw new Error(`Missing encoded submitEncryptedPayable calldata: ${proofText}`);
    }
    console.info(`[E2E] Payable submission proof verified: ${proofText.split("\n")[0]}`);
    await checkLayoutGeometry(page, "Desktop-Dark-Payables");
    await page.screenshot({ path: join(SHOT_DIR, "desktop-dark-payables.png"), fullPage: true });

    // Tab 3: Close Cycle & Decrypt Alpha only -> check Beta Canvas hover shows ACL_SEALED
    await page.getByRole("button", { name: "FHE Netting & Private Position" }).click();
    await page.getByRole("button", { name: "Close Cycle & Net" }).click();
    await page.getByRole("button", { name: "Decrypt My Net Position" }).click();
    const netAmt = await page.getByTestId("decrypted-net-amount").innerText();
    if (!netAmt.includes("cUSDT")) {
      throw new Error(`Expected decrypted net amount, got ${netAmt}`);
    }

    const canvasBox = await page.locator("canvas").boundingBox();
    if (!canvasBox) {
      throw new Error("Missing CapitalEfficiencyCanvas");
    }
    const plotW = Math.max(80, canvasBox.width - 76);
    await page.mouse.move(canvasBox.x + 56 + plotW * 0.375, canvasBox.y + canvasBox.height * 0.5);
    const betaHover = await page.getByTestId("canvas-hover-readout").innerText();
    if (!betaHover.includes("Desk Beta") || !betaHover.includes("ACL_SEALED")) {
      throw new Error(`Unrevealed Beta Canvas hover leaked plaintext: ${betaHover}`);
    }
    await page.mouse.move(canvasBox.x + 56 + plotW * 0.125, canvasBox.y + canvasBox.height * 0.5);
    const alphaHover = await page.getByTestId("canvas-hover-readout").innerText();
    if (!alphaHover.includes("Desk Alpha") || !alphaHover.includes("1,750.00 cUSDT")) {
      throw new Error(`Expected revealed Alpha amount on hover, got: ${alphaHover}`);
    }
    console.info("[E2E] HB-14 ACL_SEALED Canvas hover confidentiality verified");
    await checkLayoutGeometry(page, "Desktop-Dark-Netting");
    await page.screenshot({ path: join(SHOT_DIR, "03-desktop-dark-netting.png"), fullPage: true });

    // Tab 4: Switch to Light mode, verify ACL_SEALED counterparty rows, screenshot, settle & export CSV
    await page.getByRole("button", { name: "Atomic Net Settlement" }).click();
    await page.getByRole("button", { name: "Switch to light mode" }).click();
    const settlePreText = await page.innerText("body");
    if (!settlePreText.includes("ACL_SEALED") || !settlePreText.includes("[Encrypted euint64")) {
      throw new Error("Expected ACL_SEALED redacted counterparty rows in Settlement Tab");
    }
    await checkLayoutGeometry(page, "Desktop-Light-Settlement");
    await page.screenshot({ path: join(SHOT_DIR, "04-desktop-light-settlement.png"), fullPage: true });

    await page.getByRole("button", { name: "Execute Full Atomic Settlement" }).click();
    await page.waitForFunction(() => document.body.innerText.includes("Settled — Escrow Released"));
    const downloadPromise = page.waitForEvent("download");
    await page.getByRole("button", { name: "Export Safe CSV" }).click();
    const dl = await downloadPromise;
    const dlPath = await dl.path();
    const csvText = readFileSync(dlPath, "utf8");
    if (!csvText.includes("\"0.00\"") || !csvText.includes("ACL_SEALED")) {
      throw new Error("CSV export missing conservation residual or ACL_SEALED redaction");
    }

    const storageDump = await page.evaluate(() => Object.keys(window.localStorage));
    for (const k of storageDump) {
      if (!k.startsWith("clearmesh:v1:")) {
        throw new Error(`Unexpected localStorage key: ${k}`);
      }
    }
    if (consoleErrors.length > 0 || pageErrors.length > 0 || cspErrors.length > 0 || httpErrors.length > 0) {
      throw new Error(
        `Runtime errors detected: console=${JSON.stringify(consoleErrors)} page=${JSON.stringify(pageErrors)} csp=${JSON.stringify(cspErrors)} http=${JSON.stringify(httpErrors)}`,
      );
    }

    // 2. Mobile 390x844 Dark audit across all 4 tabs + ACL Matrix Delta fit
    const mobileCtx = await browser.newContext({
      viewport: { width: 390, height: 844 },
    });
    const mPage = await mobileCtx.newPage();
    await mPage.goto(BASE_URL, { waitUntil: "networkidle" });
    await mPage.getByRole("button", { name: "Switch to dark mode" }).click();
    await checkLayoutGeometry(mPage, "Mobile-390-Vault");

    for (const [tabLabel, headingText] of [
      ["Encrypted Payables Desk", "Submit Encrypted Payable"],
      ["FHE Netting & Private Position", "FHE Homomorphic Netting"],
      ["Atomic Net Settlement", "Atomic Net Settlement Console"],
    ]) {
      await mPage.getByRole("button", { name: tabLabel }).click();
      await mPage.getByRole("heading", { name: headingText }).waitFor();
      await checkLayoutGeometry(mPage, `Mobile-390-${tabLabel}`);
      if (tabLabel === "FHE Netting & Private Position") {
        await mPage.getByText("ACL Isolation Matrix Verifier").waitFor();
        await checkAclMatrixFit(mPage);
        await mPage.screenshot({ path: join(SHOT_DIR, "06-mobile-dark-netting.png"), fullPage: true });
      }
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
