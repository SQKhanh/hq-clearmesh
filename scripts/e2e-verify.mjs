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

async function verifyVaultAndPermitFlow(page) {
  await page.goto(BASE_URL, { waitUntil: "networkidle" });
  await page.waitForFunction(
    () => document.body.innerText.includes("LIVE · #") || document.body.innerText.includes("DEGRADED"),
    undefined,
    { timeout: 15_000 },
  );
  const bodyText1 = await page.innerText("body");
  if (!bodyText1.includes("cUSDCMock (6 dec)") || !bodyText1.includes("Verified (1 pair)")) {
    throw new Error("Expected live cUSDCMock (6 dec) and Verified (1 pair) in Shield Vault");
  }
  if (bodyText1.includes("0x7F3a")) {
    throw new Error("Forbidden fake preview address detected in UI");
  }
  await checkLayoutGeometry(page, "Desktop-Light-Vault");
  await page.screenshot({ path: join(SHOT_DIR, "desktop-light-vault.png"), fullPage: true });

  await page.getByRole("button", { name: "Shield / Wrap to cUSDT" }).click();
  await page.getByTestId("unlock-session-permit-btn").click();
  const revealedText = await page.getByTestId("vault-cusdt-balance").innerText();
  if (!revealedText.includes("6,000.00 cUSDT")) {
    throw new Error(`Expected 6,000.00 cUSDT after wrap+unlock, got: ${revealedText}`);
  }
  if (!(await page.getByTestId("margin-tier1-val").innerText()).includes("2,500.00 cUSDT")) {
    throw new Error("Expected Tier-1 margin unsealed to 2,500.00 cUSDT after 1-permit unlock");
  }

  await page.getByRole("button", { name: "Post Tier-1 Margin" }).click();
  if (!(await page.getByTestId("margin-tier1-val").innerText()).includes("3,000.00 cUSDT")) {
    throw new Error("Expected Tier-1 margin to increment to 3,000.00 cUSDT");
  }

  // Operator Pre-Flight check: Revoke -> Expired -> Re-arm 15m -> Operator Armed until
  await page.getByRole("button", { name: "Revoke Operator" }).click();
  if (!(await page.getByTestId("operator-preflight-badge").innerText()).includes("Expired")) {
    throw new Error("Expected Expired pre-flight badge after revoking operator");
  }
  await page.getByRole("button", { name: "Grant 15m Window" }).click();
  if (!(await page.getByTestId("operator-preflight-badge").innerText()).includes("Operator Armed until")) {
    throw new Error("Expected Operator Armed until HH:MM after granting window");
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
    undefined,
    { timeout: 20_000 },
  );

  await page.getByRole("button", { name: "Zeroize RAM", exact: true }).click();
  const hiddenBal = await page.getByTestId("vault-cusdt-balance").innerText();
  const hiddenMar = await page.getByTestId("margin-tier1-val").innerText();
  if (!hiddenBal.includes("********") || !hiddenMar.includes("********")) {
    throw new Error("Expected masked Vault and Margin balances after Zeroize RAM");
  }
  await page.getByTestId("unlock-session-permit-btn").click();
}

async function verifyPayablesAndNettingFlow(page, errs) {
  await page.getByRole("button", { name: "Switch to dark mode" }).click();
  await page.locator("input").first().focus();
  await page.keyboard.press("Control+k");
  await page.getByRole("dialog", { name: "ClearMesh Command Palette" }).waitFor();
  await page.getByRole("button", { name: /Open Encrypted Payables Desk/i }).click();

  await page.getByRole("heading", { name: "Submit Encrypted Payable" }).waitFor();
  const edge0Text = await page.getByTestId("edge-amt-0").innerText();
  const edge1Text = await page.getByTestId("edge-amt-1").innerText();
  if (!edge0Text.includes("10,000.00 cUSDT") || !edge1Text.includes("[Encrypted euint64")) {
    throw new Error(`Expected Edge #0 owned unlocked & Edge #1 ACL_SEALED, got ${edge0Text} / ${edge1Text}`);
  }

  const netEvents = [];
  page.on("requestfailed", (req) => netEvents.push(`FAIL:${req.url()}:${req.failure()?.errorText}`));
  page.on("requestfinished", (req) => {
    if (req.url().includes("zama")) netEvents.push(`OK:${req.url().slice(0, 70)}`);
  });
  await page.getByRole("button", { name: /Encrypt & Submit externalEuint64 Payable/i }).click();
  try {
    await page.waitForFunction(
      () => document.body.innerText.includes("6 Encrypted Edges"),
      undefined,
      { timeout: 60_000 },
    );
  } catch (e) {
    const diag = await page.evaluate(() => ({
      banner: document.querySelector("[data-testid='status-banner']")?.textContent,
      alert: document.querySelector("[role='alert']")?.textContent,
      btnTexts: Array.from(document.querySelectorAll("button")).map((b) => `${b.textContent?.trim()}[d=${b.disabled}]`),
      edgesHeading: document.body.innerText.match(/\d+ Encrypted Edges/)?.[0] ?? "none",
    }));
    throw new Error(`Submit payable timed out (${e.message}): ${JSON.stringify({ diag, netEvents, errs })}`);
  }
  const proofText = await page.getByTestId("latest-edge-proof-box").innerText();
  if (!proofText.includes("Calldata submitEncryptedPayable: 0x")) {
    throw new Error(`Missing encoded submitEncryptedPayable calldata: ${proofText}`);
  }
  await checkLayoutGeometry(page, "Desktop-Dark-Payables");
  await page.screenshot({ path: join(SHOT_DIR, "desktop-dark-payables.png"), fullPage: true });

  await page.getByRole("button", { name: "FHE Netting & Private Position" }).click();
  await page.getByRole("button", { name: "Close Cycle & Net" }).click();
  const netAmt = await page.getByTestId("decrypted-net-amount").innerText();
  if (!netAmt.includes("1,750.00 cUSDT")) {
    throw new Error(`Expected O(1) permit-unlocked 1,750.00 cUSDT net amount, got ${netAmt}`);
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
  await checkLayoutGeometry(page, "Desktop-Dark-Netting");
  await page.screenshot({ path: join(SHOT_DIR, "03-desktop-dark-netting.png"), fullPage: true });
}

async function verifySettlementAndWave2Flow(page) {
  await page.getByRole("button", { name: "Atomic Net Settlement" }).click();
  await page.getByRole("button", { name: "Switch to light mode" }).click();
  if (!(await page.innerText("body")).includes("ACL_SEALED")) {
    throw new Error("Expected ACL_SEALED counterparty rows in Settlement Tab");
  }

  await page.getByRole("button", { name: "7,200 · Tier 3" }).click();
  const wfResult = await page.getByTestId("waterfall-result-box").innerText();
  if (!wfResult.includes("1,000 scenarios") || !wfResult.includes("0.00 cUSDT")) {
    throw new Error(`Unexpected Waterfall stress result: ${wfResult}`);
  }
  if (!(await page.getByTestId("waterfall-pvp-badge").innerText()).includes("PvP Preserved")) {
    throw new Error("Expected PvP Preserved badge for 7,200 shock");
  }
  if (!(await page.getByTestId("leg-verify-beta").innerText()).includes("ACL_SEALED")) {
    throw new Error("Waterfall stress leaked Desk Beta leg state");
  }

  await page.getByTestId("grant-auditor-btn").click();
  await page.getByTestId("toggle-auditor-view-btn").click();
  const audEdge0 = await page.getByTestId("auditor-edge-read-0").innerText();
  const audEdge1 = await page.getByTestId("auditor-edge-read-1").innerText();
  if (!audEdge0.includes("10,000.00 cUSDT") || !audEdge1.includes("ACL_DENIED")) {
    throw new Error(`Scoped auditor leak detected: e0=${audEdge0} e1=${audEdge1}`);
  }
  await page.getByTestId("toggle-auditor-view-btn").click();

  await page.getByRole("button", { name: "Execute Full Atomic Settlement" }).click();
  await page.waitForFunction(() => document.body.innerText.includes("Settled — Escrow Released"));
  const alphaLeg = await page.getByTestId("leg-verify-alpha").innerText();
  const betaLeg = await page.getByTestId("leg-verify-beta").innerText();
  if (!alphaLeg.includes("VERIFIED") || !betaLeg.includes("ACL_SEALED")) {
    throw new Error(`Unexpected post-settle leg verification: alpha=${alphaLeg} beta=${betaLeg}`);
  }

  await checkLayoutGeometry(page, "Desktop-Light-Settlement");
  await page.screenshot({ path: join(SHOT_DIR, "04-desktop-light-settlement.png"), fullPage: true });

  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export Safe CSV" }).click();
  const dl = await downloadPromise;
  const csvText = readFileSync(await dl.path(), "utf8");
  if (!csvText.includes("\"0.00\"") || !csvText.includes("ACL_SEALED")) {
    throw new Error("CSV export missing conservation residual or ACL_SEALED redaction");
  }

  // HB-24 E2E Proof: Zeroize RAM clears lastWaterfallStress DOM box, and re-running sealed hides T1/T2
  await page.getByRole("button", { name: "Zeroize RAM", exact: true }).click();
  if ((await page.getByTestId("waterfall-result-box").count()) !== 0) {
    throw new Error("HB-24: Expected Zeroize RAM to remove waterfall-result-box from DOM");
  }
  await page.getByRole("button", { name: "7,200 · Tier 3" }).click();
  const sealedT1 = await page.getByTestId("waterfall-tier1-drawn").innerText();
  const sealedT2 = await page.getByTestId("waterfall-tier2-drawn").innerText();
  if (sealedT1 !== "ACL_SEALED" || sealedT2 !== "ACL_SEALED") {
    throw new Error(`HB-24: Expected ACL_SEALED waterfall margins when unpermitted, got T1=${sealedT1}, T2=${sealedT2}`);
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
    const executablePath = resolveChromiumExecutable();
    browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });

    const page = await (await browser.newContext({
      viewport: { width: 1440, height: 900 },
      acceptDownloads: true,
    })).newPage();
    const errs = [];
    page.on("console", (m) => { if (m.type() === "error") errs.push(`console:${m.text()}`); });
    page.on("pageerror", (e) => errs.push(`page:${e.message}`));
    page.on("securitypolicyviolation", (ev) => errs.push(`csp:${ev.violatedDirective}:${ev.blockedURI}`));
    page.on("response", (r) => { if (r.url().startsWith(BASE_URL) && r.status() >= 400) errs.push(`http:${r.status()}`); });

    await verifyVaultAndPermitFlow(page);
    await verifyPayablesAndNettingFlow(page, errs);
    await verifySettlementAndWave2Flow(page);

    for (const k of await page.evaluate(() => Object.keys(window.localStorage))) {
      if (!k.startsWith("clearmesh:v1:")) throw new Error(`Unexpected localStorage key: ${k}`);
    }
    if (errs.length > 0) throw new Error(`Runtime errors detected: ${JSON.stringify(errs)}`);

    const mPage = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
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
      if (tabLabel === "Encrypted Payables Desk") {
        await mPage.getByTestId("mobile-edge-cards").waitFor();
        await mPage.screenshot({ path: join(SHOT_DIR, "08-mobile-dark-payables.png"), fullPage: true });
      }
      if (tabLabel === "FHE Netting & Private Position") {
        await mPage.getByText("ACL Isolation Matrix Verifier").waitFor();
        await checkAclMatrixFit(mPage);
        await mPage.screenshot({ path: join(SHOT_DIR, "06-mobile-dark-netting.png"), fullPage: true });
      }
      if (tabLabel === "Atomic Net Settlement") {
        const settleCards = mPage.getByTestId("mobile-settlement-cards");
        await settleCards.waitFor();
        const cardText = await settleCards.innerText();
        if (!cardText.includes("ERC-7984 Leg") || !cardText.includes("ACL_SEALED")) {
          throw new Error(`Mobile settlement cards missing full labels: ${cardText}`);
        }
        await mPage.screenshot({ path: join(SHOT_DIR, "07-mobile-dark-settlement.png"), fullPage: true });
      }
    }
    console.info("[E2E] ALL DESKTOP (1440x900) & MOBILE (390x844) WAVE 2.0 CHECKS PASSED");
  } finally {
    if (browser) await browser.close();
    if (serverProc.pid) {
      try { execSync(`taskkill /PID ${serverProc.pid} /T /F`, { stdio: "ignore" }); } catch { serverProc.kill(); }
    }
  }
}
main().catch((err) => { console.error("[E2E_FAILED]", err); process.exit(1); });
