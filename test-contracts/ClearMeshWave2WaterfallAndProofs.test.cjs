const { expect } = require("chai");
const { ethers, fhevm } = require("hardhat");
const { time } = require("@nomicfoundation/hardhat-network-helpers");
const { FhevmType } = require("@fhevm/hardhat-plugin");

const ONE_USDT_6 = 1_000_000n;
const ONE_USDT_18 = 1_000_000_000_000_000_000n;

describe("ClearMesh v2.0 Waterfall, Macro Proof, Anti-Silent-0 & Auditor Suite", function () {
  let alice;
  let bob;
  let charlie;
  let dave;
  let eve;
  let outsider;

  async function deployFixture() {
    const signers = await ethers.getSigners();
    [alice, bob, charlie, dave, eve, outsider] = signers;

    const UsdtFactory = await ethers.getContractFactory("UsdtMockToken");
    const usdt = await UsdtFactory.deploy();
    await usdt.waitForDeployment();

    const WrapperFactory = await ethers.getContractFactory("ConfidentialUsdtMock");
    const cUsdt = await WrapperFactory.deploy(await usdt.getAddress());
    await cUsdt.waitForDeployment();

    const ChFactory = await ethers.getContractFactory("ClearMeshClearinghouse");
    const clearinghouse = await ChFactory.deploy();
    await clearinghouse.waitForDeployment();

    return {
      usdt,
      cUsdt,
      clearinghouse,
      cUsdtAddr: await cUsdt.getAddress(),
      chAddr: await clearinghouse.getAddress(),
    };
  }

  async function fundAndWrap(usdt, cUsdt, cUsdtAddr, signer, amount18) {
    await (await usdt.faucet(signer.address, amount18)).wait();
    await (await usdt.connect(signer).approve(cUsdtAddr, amount18)).wait();
    await (await cUsdt.connect(signer).wrap(signer.address, amount18)).wait();
  }

  async function armOperator(cUsdt, chAddr, signer, ttlSec = 7200) {
    const until = (await time.latest()) + ttlSec;
    await (await cUsdt.connect(signer).setOperator(chAddr, until)).wait();
  }

  async function runSolventAudit(clearinghouse, cycleId) {
    const rc = await (await clearinghouse.requestCycleSolventAudit(cycleId)).wait();
    const ev = rc.logs
      .map((l) => {
        try {
          return clearinghouse.interface.parseLog(l);
        } catch {
          return null;
        }
      })
      .find((p) => p && p.name === "CycleSolventAuditRequested");
    const h = ev.args[1];
    const dec = await fhevm.publicDecrypt([h]);
    return { clearSolvent: Boolean(dec.clearValues[h]), decryptionProof: dec.decryptionProof };
  }

  it("Test 11: 4-tier FHE default waterfall absorbs silent-0 default & preserves 100% PvP finality", async function () {
    const { usdt, cUsdt, clearinghouse, cUsdtAddr, chAddr } = await deployFixture();
    // Alice funds ONLY margin collateral (40 T1 + 35 T2) and leaves 0 wallet cUSDT; Eve funds 30 T3 reserve
    await fundAndWrap(usdt, cUsdt, cUsdtAddr, alice, 75n * ONE_USDT_18);
    await fundAndWrap(usdt, cUsdt, cUsdtAddr, eve, 30n * ONE_USDT_18);
    await armOperator(cUsdt, chAddr, alice);
    await armOperator(cUsdt, chAddr, eve);

    const deadline = (await time.latest()) + 3600;
    await (
      await clearinghouse.createCycle([alice.address, bob.address, charlie.address], cUsdtAddr, deadline)
    ).wait();
    await (await clearinghouse.connect(bob).optInToCycle(0)).wait();
    await (await clearinghouse.connect(charlie).optInToCycle(0)).wait();

    const encT1 = await fhevm.createEncryptedInput(chAddr, alice.address).add64(40n * ONE_USDT_6).encrypt();
    await (
      await clearinghouse.connect(alice).postMargin(cUsdtAddr, false, encT1.handles[0], encT1.inputProof)
    ).wait();
    const encT2 = await fhevm.createEncryptedInput(chAddr, alice.address).add64(35n * ONE_USDT_6).encrypt();
    await (
      await clearinghouse.connect(alice).postMargin(cUsdtAddr, true, encT2.handles[0], encT2.inputProof)
    ).wait();
    const encT3 = await fhevm.createEncryptedInput(chAddr, eve.address).add64(30n * ONE_USDT_6).encrypt();
    await (
      await clearinghouse.connect(eve).fundCycleDefaultReserve(0, encT3.handles[0], encT3.inputProof)
    ).wait();

    const eAB = await fhevm.createEncryptedInput(chAddr, alice.address).add64(60n * ONE_USDT_6).encrypt();
    await (await clearinghouse.connect(alice).submitEncryptedPayable(0, bob.address, eAB.handles[0], eAB.inputProof)).wait();
    const eAC = await fhevm.createEncryptedInput(chAddr, alice.address).add64(40n * ONE_USDT_6).encrypt();
    await (await clearinghouse.connect(alice).submitEncryptedPayable(0, charlie.address, eAC.handles[0], eAC.inputProof)).wait();
    await (await clearinghouse.closeCycle(0)).wait();

    // Alice tries settleNetDeficit with 0 wallet cUSDT -> ERC-7984 silently transfers 0; legFundedOk stays false!
    await (await clearinghouse.connect(alice).settleNetDeficit(0)).wait();
    const legBeforeWf = await clearinghouse.getMyLegFundedHandle(0, alice.address);
    expect(await clearinghouse.isHandleAllowed(legBeforeWf, bob.address)).to.equal(false);
    expect(await fhevm.userDecryptEbool(legBeforeWf, chAddr, alice)).to.equal(false);

    // Phase 1 (< settlementDeadline): executeDefaultWaterfall MUST revert SettlementWindowStillOpen (HB-23)
    await expect(clearinghouse.executeDefaultWaterfall(0, alice.address)).to.be.revertedWithCustomError(
      clearinghouse,
      "SettlementWindowStillOpen",
    );

    // Advance into Phase 2 [settlementDeadline, waterfallDeadline): execute 4-tier waterfall -> uncovered = 0!
    await time.increase(3605);
    await expect(clearinghouse.executeDefaultWaterfall(0, alice.address)).to.emit(
      clearinghouse,
      "DefaultWaterfallExecuted",
    );
    const legAfterWf = await clearinghouse.getMyLegFundedHandle(0, alice.address);
    expect(await fhevm.userDecryptEbool(legAfterWf, chAddr, alice)).to.equal(true);

    // Alice's remaining Tier 1 & Tier 2 should both be 0 (never revealed to bob/charlie!)
    const margins = await clearinghouse.getMyMarginHandles(cUsdtAddr, alice.address);
    expect(await clearinghouse.isHandleAllowed(margins.initialMarginHandle, bob.address)).to.equal(false);
    expect(await fhevm.userDecryptEuint(FhevmType.euint64, margins.initialMarginHandle, chAddr, alice)).to.equal(0n);
    expect(await fhevm.userDecryptEuint(FhevmType.euint64, margins.excessBufferHandle, chAddr, alice)).to.equal(0n);

    // Finalize and guarantee 100% PvP payout to Bob (60) and Charlie (40)
    const audit = await runSolventAudit(clearinghouse, 0);
    expect(audit.clearSolvent).to.equal(true);
    await (await clearinghouse.finalizeCycle(0, audit.clearSolvent, audit.decryptionProof)).wait();

    await (await clearinghouse.connect(bob).claimNetSurplus(0)).wait();
    await (await clearinghouse.connect(charlie).claimNetSurplus(0)).wait();
    expect(
      await fhevm.userDecryptEuint(FhevmType.euint64, await cUsdt.confidentialBalanceOf(bob.address), cUsdtAddr, bob),
    ).to.equal(60n * ONE_USDT_6);
    expect(
      await fhevm.userDecryptEuint(FhevmType.euint64, await cUsdt.confidentialBalanceOf(charlie.address), cUsdtAddr, charlie),
    ).to.equal(40n * ONE_USDT_6);
  });

  it("Test 12: Tier 4 exhaustion triggers cancel, refunds escrow + T1/T2, and restores T3 default fund", async function () {
    const { usdt, cUsdt, clearinghouse, cUsdtAddr, chAddr } = await deployFixture();
    await fundAndWrap(usdt, cUsdt, cUsdtAddr, alice, 30n * ONE_USDT_18);
    await fundAndWrap(usdt, cUsdt, cUsdtAddr, bob, 25n * ONE_USDT_18);
    await fundAndWrap(usdt, cUsdt, cUsdtAddr, eve, 15n * ONE_USDT_18);
    await armOperator(cUsdt, chAddr, alice);
    await armOperator(cUsdt, chAddr, bob);
    await armOperator(cUsdt, chAddr, eve);

    const deadline = (await time.latest()) + 3600;
    await (
      await clearinghouse.createCycleWithWindow(
        [alice.address, bob.address, charlie.address, dave.address],
        cUsdtAddr,
        deadline,
        600n,
      )
    ).wait();
    for (const s of [bob, charlie, dave]) {
      await (await clearinghouse.connect(s).optInToCycle(0)).wait();
    }

    const encT1 = await fhevm.createEncryptedInput(chAddr, alice.address).add64(20n * ONE_USDT_6).encrypt();
    await (await clearinghouse.connect(alice).postMargin(cUsdtAddr, false, encT1.handles[0], encT1.inputProof)).wait();
    const encT2 = await fhevm.createEncryptedInput(chAddr, alice.address).add64(10n * ONE_USDT_6).encrypt();
    await (await clearinghouse.connect(alice).postMargin(cUsdtAddr, true, encT2.handles[0], encT2.inputProof)).wait();
    const encT3 = await fhevm.createEncryptedInput(chAddr, eve.address).add64(15n * ONE_USDT_6).encrypt();
    await (await clearinghouse.connect(eve).fundCycleDefaultReserve(0, encT3.handles[0], encT3.inputProof)).wait();

    // Alice -> Charlie 100 (shortfall exceeds 45 reserves!); Bob -> Dave 25 (honest debtor settles)
    const eA = await fhevm.createEncryptedInput(chAddr, alice.address).add64(100n * ONE_USDT_6).encrypt();
    await (await clearinghouse.connect(alice).submitEncryptedPayable(0, charlie.address, eA.handles[0], eA.inputProof)).wait();
    const eB = await fhevm.createEncryptedInput(chAddr, bob.address).add64(25n * ONE_USDT_6).encrypt();
    await (await clearinghouse.connect(bob).submitEncryptedPayable(0, dave.address, eB.handles[0], eB.inputProof)).wait();

    await (await clearinghouse.closeCycle(0)).wait();
    await (await clearinghouse.connect(bob).settleNetDeficit(0)).wait();
    await time.increase(605);
    await (await clearinghouse.executeDefaultWaterfall(0, alice.address)).wait();

    // Still uncovered = 55 -> legFundedOk == false, audit == false
    expect(await fhevm.userDecryptEbool(await clearinghouse.getMyLegFundedHandle(0, alice.address), chAddr, alice)).to.equal(false);
    const audit = await runSolventAudit(clearinghouse, 0);
    expect(audit.clearSolvent).to.equal(false);

    // Tier 4 waterfallDeadline expiry cancels cycle, refunds Bob (25), Alice T1+T2 (30), and restores T3 (15) to Eve!
    await time.increase(605);
    await (await clearinghouse.cancelExpiredCycle(0)).wait();
    await (await clearinghouse.connect(bob).refundCancelledDeposit(0)).wait();
    await (await clearinghouse.connect(alice).refundCancelledDeposit(0)).wait();
    await (await clearinghouse.restoreDefaultReserveOnCancel(0)).wait();
    await (await clearinghouse.connect(eve).withdrawCycleDefaultReserve(0)).wait();
    expect(
      await fhevm.userDecryptEuint(FhevmType.euint64, await cUsdt.confidentialBalanceOf(eve.address), cUsdtAddr, eve),
    ).to.equal(15n * ONE_USDT_6);

    expect(
      await fhevm.userDecryptEuint(FhevmType.euint64, await cUsdt.confidentialBalanceOf(bob.address), cUsdtAddr, bob),
    ).to.equal(25n * ONE_USDT_6);
    expect(
      await fhevm.userDecryptEuint(FhevmType.euint64, await cUsdt.confidentialBalanceOf(alice.address), cUsdtAddr, alice),
    ).to.equal(30n * ONE_USDT_6);
  });

  it("Test 13: locks margin withdrawal during active cycles and unlocks cleanly after finality", async function () {
    const { usdt, cUsdt, clearinghouse, cUsdtAddr, chAddr } = await deployFixture();
    await fundAndWrap(usdt, cUsdt, cUsdtAddr, alice, 50n * ONE_USDT_18);
    await armOperator(cUsdt, chAddr, alice);

    const encPost = await fhevm.createEncryptedInput(chAddr, alice.address).add64(50n * ONE_USDT_6).encrypt();
    await (await clearinghouse.connect(alice).postMargin(cUsdtAddr, false, encPost.handles[0], encPost.inputProof)).wait();

    const deadline = (await time.latest()) + 3600;
    await (await clearinghouse.createCycleWithWindow([alice.address, bob.address], cUsdtAddr, deadline, 300n)).wait();
    expect(await clearinghouse.activeCyclesCount(alice.address, cUsdtAddr)).to.equal(1n);

    const encWd = await fhevm.createEncryptedInput(chAddr, alice.address).add64(10n * ONE_USDT_6).encrypt();
    await expect(
      clearinghouse.connect(alice).withdrawUnencumberedMargin(cUsdtAddr, false, encWd.handles[0], encWd.inputProof),
    ).to.be.revertedWithCustomError(clearinghouse, "MarginLockedInActiveCycles");

    await (await clearinghouse.closeCycle(0)).wait();
    const audit = await runSolventAudit(clearinghouse, 0);
    await (await clearinghouse.finalizeCycle(0, audit.clearSolvent, audit.decryptionProof)).wait();
    expect(await clearinghouse.activeCyclesCount(alice.address, cUsdtAddr)).to.equal(0n);

    const encWdAfter = await fhevm.createEncryptedInput(chAddr, alice.address).add64(20n * ONE_USDT_6).encrypt();
    await (
      await clearinghouse.connect(alice).withdrawUnencumberedMargin(cUsdtAddr, false, encWdAfter.handles[0], encWdAfter.inputProof)
    ).wait();
    expect(
      await fhevm.userDecryptEuint(FhevmType.euint64, await cUsdt.confidentialBalanceOf(alice.address), cUsdtAddr, alice),
    ).to.equal(20n * ONE_USDT_6);
  });

  it("Test 14: attests macro gross/net volume via KMS checkSignatures while keeping individual handles private", async function () {
    const { usdt, cUsdt, clearinghouse, cUsdtAddr, chAddr } = await deployFixture();
    await fundAndWrap(usdt, cUsdt, cUsdtAddr, alice, 500n * ONE_USDT_18);
    await armOperator(cUsdt, chAddr, alice);

    const deadline = (await time.latest()) + 3600;
    await (await clearinghouse.createCycle([alice.address, bob.address, charlie.address], cUsdtAddr, deadline)).wait();
    await (await clearinghouse.connect(bob).optInToCycle(0)).wait();
    await (await clearinghouse.connect(charlie).optInToCycle(0)).wait();

    // 10k + 9.8k + 9.5k = 29.3k gross -> net = 500 cUSDT (58.6x)
    for (const [from, to, amt] of [
      [alice, bob, 10_000n * ONE_USDT_6],
      [bob, charlie, 9_800n * ONE_USDT_6],
      [charlie, alice, 9_500n * ONE_USDT_6],
    ]) {
      const enc = await fhevm.createEncryptedInput(chAddr, from.address).add64(amt).encrypt();
      await (await clearinghouse.connect(from).submitEncryptedPayable(0, to.address, enc.handles[0], enc.inputProof)).wait();
    }

    await (await clearinghouse.closeCycle(0)).wait();
    await (await clearinghouse.connect(alice).settleNetDeficit(0)).wait();

    const rc = await (await clearinghouse.requestCycleMacroAudit(0)).wait();
    const ev = rc.logs
      .map((l) => {
        try {
          return clearinghouse.interface.parseLog(l);
        } catch {
          return null;
        }
      })
      .find((p) => p && p.name === "CycleMacroAuditRequested");
    const [solventH, grossH, netH] = [ev.args[1], ev.args[2], ev.args[3]];
    const dec = await fhevm.publicDecrypt([solventH, grossH, netH]);
    const clearSolvent = Boolean(dec.clearValues[solventH]);
    const clearGross = BigInt(dec.clearValues[grossH]);
    const clearNet = BigInt(dec.clearValues[netH]);

    // Zero individual handles ever marked publicly decryptable
    const handlesA = await clearinghouse.getMyHandles(0, alice.address);
    const edges = await clearinghouse.getEdgeCommitments(0);
    expect(await clearinghouse.isHandlePubliclyDecryptable(handlesA.netAmountHandle)).to.equal(false);
    expect(await clearinghouse.isHandlePubliclyDecryptable(edges[0].handle)).to.equal(false);

    // Tampered netVolume must revert checkSignatures!
    await expect(
      clearinghouse.finalizeCycleWithMacroProof(0, clearSolvent, clearGross, clearNet + 1n, dec.decryptionProof),
    ).to.be.reverted;

    await (
      await clearinghouse.finalizeCycleWithMacroProof(0, clearSolvent, clearGross, clearNet, dec.decryptionProof)
    ).wait();
    const att = await clearinghouse.getMacroAttestation(0);
    expect(att.attested).to.equal(true);
    expect(att.clearGrossVolume).to.equal(29_300n * ONE_USDT_6);
    expect(att.clearNetVolume).to.equal(500n * ONE_USDT_6);
  });

  it("Test 15: grantAuditorReadAccess discloses strictly 1 edge to auditor without exposing other edges", async function () {
    const { cUsdtAddr, clearinghouse, chAddr } = await deployFixture();
    const deadline = (await time.latest()) + 3600;
    await (await clearinghouse.createCycle([alice.address, bob.address, charlie.address], cUsdtAddr, deadline)).wait();
    await (await clearinghouse.connect(bob).optInToCycle(0)).wait();
    await (await clearinghouse.connect(charlie).optInToCycle(0)).wait();

    const e0 = await fhevm.createEncryptedInput(chAddr, alice.address).add64(1_000n * ONE_USDT_6).encrypt();
    await (await clearinghouse.connect(alice).submitEncryptedPayable(0, bob.address, e0.handles[0], e0.inputProof)).wait();
    const e1 = await fhevm.createEncryptedInput(chAddr, bob.address).add64(800n * ONE_USDT_6).encrypt();
    await (await clearinghouse.connect(bob).submitEncryptedPayable(0, charlie.address, e1.handles[0], e1.inputProof)).wait();

    const h0 = await clearinghouse.getEdgeAmountHandle(0, 0);
    const h1 = await clearinghouse.getEdgeAmountHandle(0, 1);
    expect(await clearinghouse.isHandleAllowed(h0, eve.address)).to.equal(false);

    await expect(
      clearinghouse.connect(outsider).grantAuditorReadAccess(0, 0, eve.address),
    ).to.be.revertedWithCustomError(clearinghouse, "UnauthorizedAuditorGrant");
    await expect(
      clearinghouse.connect(alice).grantAuditorReadAccess(0, 0, ethers.ZeroAddress),
    ).to.be.revertedWithCustomError(clearinghouse, "InvalidAuditorAddress");

    await expect(clearinghouse.connect(alice).grantAuditorReadAccess(0, 0, eve.address)).to.emit(
      clearinghouse,
      "AuditorDisclosureGranted",
    );
    expect(await clearinghouse.isHandleAllowed(h0, eve.address)).to.equal(true);
    expect(await clearinghouse.isHandleAllowed(h1, eve.address)).to.equal(false);
    expect(await clearinghouse.isHandlePubliclyDecryptable(h0)).to.equal(false);
    expect(await fhevm.userDecryptEuint(FhevmType.euint64, h0, chAddr, eve)).to.equal(1_000n * ONE_USDT_6);
  });

  it("Test 16: initializes creditor legFundedOk=true and debtor legFundedOk=false until full settlement", async function () {
    const { usdt, cUsdt, clearinghouse, cUsdtAddr, chAddr } = await deployFixture();
    await fundAndWrap(usdt, cUsdt, cUsdtAddr, alice, 500n * ONE_USDT_18);
    await armOperator(cUsdt, chAddr, alice);

    const deadline = (await time.latest()) + 3600;
    await (await clearinghouse.createCycle([alice.address, bob.address], cUsdtAddr, deadline)).wait();
    await (await clearinghouse.connect(bob).optInToCycle(0)).wait();
    const e0 = await fhevm.createEncryptedInput(chAddr, alice.address).add64(250n * ONE_USDT_6).encrypt();
    await (await clearinghouse.connect(alice).submitEncryptedPayable(0, bob.address, e0.handles[0], e0.inputProof)).wait();
    await (await clearinghouse.closeCycle(0)).wait();

    expect(
      await fhevm.userDecryptEbool(await clearinghouse.getMyLegFundedHandle(0, bob.address), chAddr, bob),
    ).to.equal(true);
    expect(
      await fhevm.userDecryptEbool(await clearinghouse.getMyLegFundedHandle(0, alice.address), chAddr, alice),
    ).to.equal(false);

    await (await clearinghouse.connect(alice).settleNetDeficit(0)).wait();
    expect(
      await fhevm.userDecryptEbool(await clearinghouse.getMyLegFundedHandle(0, alice.address), chAddr, alice),
    ).to.equal(true);
  });
});
