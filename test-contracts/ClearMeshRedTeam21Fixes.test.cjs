const { expect } = require("chai");
const { ethers, fhevm } = require("hardhat");
const { time } = require("@nomicfoundation/hardhat-network-helpers");
const { FhevmType } = require("@fhevm/hardhat-plugin");

const ONE_USDT_6 = 1_000_000n;
const ONE_USDT_18 = 1_000_000_000_000_000_000n;

describe("ClearMesh v2.1 Red-Team #21 Hardening Suite (HB-20..23)", function () {
  let alice;
  let bob;
  let charlie;
  let sybilA;
  let sybilB;
  let outsider;

  async function deployFixture() {
    [alice, bob, charlie, sybilA, sybilB, outsider] = await ethers.getSigners();
    const usdt = await (await ethers.getContractFactory("UsdtMockToken")).deploy();
    await usdt.waitForDeployment();
    const cUsdt = await (await ethers.getContractFactory("ConfidentialUsdtMock")).deploy(await usdt.getAddress());
    await cUsdt.waitForDeployment();
    const clearinghouse = await (await ethers.getContractFactory("ClearMeshClearinghouse")).deploy();
    await clearinghouse.waitForDeployment();
    return { usdt, cUsdt, clearinghouse, cUsdtAddr: await cUsdt.getAddress(), chAddr: await clearinghouse.getAddress() };
  }

  async function fundAndWrap(usdt, cUsdt, cUsdtAddr, signer, amount18) {
    await (await usdt.faucet(signer.address, amount18)).wait();
    await (await usdt.connect(signer).approve(cUsdtAddr, amount18)).wait();
    await (await cUsdt.connect(signer).wrap(signer.address, amount18)).wait();
  }

  async function armOperator(cUsdt, chAddr, signer, ttlSec = 14400) {
    await (await cUsdt.connect(signer).setOperator(chAddr, (await time.latest()) + ttlSec)).wait();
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

  it("HB-20 PoC: blocks Sybil Tier-3 reserve drain via strict cycle-isolated pools", async function () {
    const { usdt, cUsdt, clearinghouse, cUsdtAddr, chAddr } = await deployFixture();
    await fundAndWrap(usdt, cUsdt, cUsdtAddr, charlie, 300n * ONE_USDT_18);
    await armOperator(cUsdt, chAddr, charlie);

    const sub0 = (await time.latest()) + 3600;
    await (await clearinghouse.connect(alice).createCycleWithWindow([alice.address, bob.address], cUsdtAddr, sub0, 60n)).wait();
    await (await clearinghouse.connect(bob).optInToCycle(0)).wait();
    const eC = await fhevm.createEncryptedInput(chAddr, charlie.address).add64(300n * ONE_USDT_6).encrypt();
    await (await clearinghouse.connect(charlie).fundCycleDefaultReserve(0, eC.handles[0], eC.inputProof)).wait();

    // Sybil pair with 0 collateral spawns Cycle 1 -> cannot touch Cycle 0's 300e6 reserve!
    const sub1 = (await time.latest()) + 3600;
    await (await clearinghouse.connect(sybilA).createCycleWithWindow([sybilA.address, sybilB.address], cUsdtAddr, sub1, 60n)).wait();
    await (await clearinghouse.connect(sybilB).optInToCycle(1)).wait();
    const eSyb = await fhevm.createEncryptedInput(chAddr, sybilA.address).add64(300n * ONE_USDT_6).encrypt();
    await (await clearinghouse.connect(sybilA).submitEncryptedPayable(1, sybilB.address, eSyb.handles[0], eSyb.inputProof)).wait();
    await (await clearinghouse.connect(sybilA).closeCycle(1)).wait();
    await time.increase(65);
    await (await clearinghouse.connect(sybilA).executeDefaultWaterfall(1, sybilA.address)).wait();

    const sybAudit = await runSolventAudit(clearinghouse, 1);
    expect(sybAudit.clearSolvent).to.equal(false);
    await expect(clearinghouse.finalizeCycle(1, sybAudit.clearSolvent, sybAudit.decryptionProof)).to.be.revertedWithCustomError(clearinghouse, "CycleNotSolvent");
    await expect(clearinghouse.connect(sybilB).claimNetSurplus(1)).to.be.revertedWithCustomError(clearinghouse, "WrongCycleState");

    // Honest Cycle 0 settles & Charlie recovers all 300e6 intact
    await (await clearinghouse.connect(alice).closeCycle(0)).wait();
    const audit0 = await runSolventAudit(clearinghouse, 0);
    await (await clearinghouse.finalizeCycle(0, audit0.clearSolvent, audit0.decryptionProof)).wait();
    await (await clearinghouse.connect(charlie).withdrawCycleDefaultReserve(0)).wait();
    expect(await fhevm.userDecryptEuint(FhevmType.euint64, await cUsdt.confidentialBalanceOf(charlie.address), cUsdtAddr, charlie)).to.equal(300n * ONE_USDT_6);
  });

  it("HB-21 PoC: defeats permanent margin lock DoS via opt-in, token-scoped locks, & deadline bounds", async function () {
    const { usdt, cUsdt, clearinghouse, cUsdtAddr, chAddr } = await deployFixture();
    await fundAndWrap(usdt, cUsdt, cUsdtAddr, alice, 100n * ONE_USDT_18);
    await armOperator(cUsdt, chAddr, alice);
    const encM = await fhevm.createEncryptedInput(chAddr, alice.address).add64(100n * ONE_USDT_6).encrypt();
    await (await clearinghouse.connect(alice).postMargin(cUsdtAddr, false, encM.handles[0], encM.inputProof)).wait();

    const now = await time.latest();
    for (const badSub of [now + 10, now + 31 * 86_400, (1n << 48n) - 1n]) {
      await expect(clearinghouse.connect(sybilA).createCycle([alice.address, sybilA.address], cUsdtAddr, badSub)).to.be.revertedWithCustomError(clearinghouse, "InvalidSubmissionDeadline");
    }

    // Stranger adds Alice without opt-in -> activeCyclesCount stays 0, payable targeting Alice reverts, withdrawal works!
    await (await clearinghouse.connect(sybilA).createCycle([alice.address, sybilA.address], cUsdtAddr, now + 3600)).wait();
    expect(await clearinghouse.activeCyclesCount(alice.address, cUsdtAddr)).to.equal(0n);
    const eAtk = await fhevm.createEncryptedInput(chAddr, sybilA.address).add64(10n * ONE_USDT_6).encrypt();
    await expect(clearinghouse.connect(sybilA).submitEncryptedPayable(0, alice.address, eAtk.handles[0], eAtk.inputProof)).to.be.revertedWithCustomError(clearinghouse, "ParticipantNotOptedIn");

    const encWd = await fhevm.createEncryptedInput(chAddr, alice.address).add64(40n * ONE_USDT_6).encrypt();
    await (await clearinghouse.connect(alice).withdrawUnencumberedMargin(cUsdtAddr, false, encWd.handles[0], encWd.inputProof)).wait();
    expect(await fhevm.userDecryptEuint(FhevmType.euint64, await cUsdt.confidentialBalanceOf(alice.address), cUsdtAddr, alice)).to.equal(40n * ONE_USDT_6);

    // Separate fake token opt-in never locks Alice's cUSDT margin
    const fakeTok = await (await ethers.getContractFactory("UsdtMockToken")).deploy();
    await fakeTok.waitForDeployment();
    await (await clearinghouse.connect(alice).createCycle([alice.address, sybilA.address], await fakeTok.getAddress(), (await time.latest()) + 3600)).wait();
    expect(await clearinghouse.activeCyclesCount(alice.address, await fakeTok.getAddress())).to.equal(1n);
    expect(await clearinghouse.activeCyclesCount(alice.address, cUsdtAddr)).to.equal(0n);
    const encWd2 = await fhevm.createEncryptedInput(chAddr, alice.address).add64(60n * ONE_USDT_6).encrypt();
    await (await clearinghouse.connect(alice).withdrawUnencumberedMargin(cUsdtAddr, false, encWd2.handles[0], encWd2.inputProof)).wait();
    expect(await fhevm.userDecryptEuint(FhevmType.euint64, await cUsdt.confidentialBalanceOf(alice.address), cUsdtAddr, alice)).to.equal(100n * ONE_USDT_6);
  });

  it("HB-22 PoC: LPs withdraw exact unused Tier-3 contributions on SETTLED & CANCELLED cycles idempotently", async function () {
    const { usdt, cUsdt, clearinghouse, cUsdtAddr, chAddr } = await deployFixture();
    await fundAndWrap(usdt, cUsdt, cUsdtAddr, charlie, 200n * ONE_USDT_18);
    await armOperator(cUsdt, chAddr, charlie);

    // Cycle 0: Charlie funds 200e6; Waterfall absorbs 50e6 -> settles -> Charlie recovers 150e6, double-withdraw pays 0
    const sub0 = (await time.latest()) + 3600;
    await (await clearinghouse.connect(alice).createCycleWithWindow([alice.address, bob.address], cUsdtAddr, sub0, 60n)).wait();
    await (await clearinghouse.connect(bob).optInToCycle(0)).wait();
    const eF0 = await fhevm.createEncryptedInput(chAddr, charlie.address).add64(200n * ONE_USDT_6).encrypt();
    await (await clearinghouse.connect(charlie).fundCycleDefaultReserve(0, eF0.handles[0], eF0.inputProof)).wait();
    const eP0 = await fhevm.createEncryptedInput(chAddr, alice.address).add64(50n * ONE_USDT_6).encrypt();
    await (await clearinghouse.connect(alice).submitEncryptedPayable(0, bob.address, eP0.handles[0], eP0.inputProof)).wait();
    await (await clearinghouse.connect(alice).closeCycle(0)).wait();
    await time.increase(65);
    await (await clearinghouse.connect(bob).executeDefaultWaterfall(0, alice.address)).wait();
    const a0 = await runSolventAudit(clearinghouse, 0);
    await (await clearinghouse.finalizeCycle(0, a0.clearSolvent, a0.decryptionProof)).wait();

    await (await clearinghouse.connect(charlie).withdrawCycleDefaultReserve(0)).wait();
    await (await clearinghouse.connect(charlie).withdrawCycleDefaultReserve(0)).wait();
    expect(await fhevm.userDecryptEuint(FhevmType.euint64, await cUsdt.confidentialBalanceOf(charlie.address), cUsdtAddr, charlie)).to.equal(150n * ONE_USDT_6);

    // Cycle 1: Top up +200e6 -> fund 200e6 -> expires -> CANCELLED -> Charlie recovers full 200e6 (150 + 200 = 350)
    await fundAndWrap(usdt, cUsdt, cUsdtAddr, charlie, 200n * ONE_USDT_18);
    const sub1 = (await time.latest()) + 3600;
    await (await clearinghouse.connect(alice).createCycleWithWindow([alice.address, bob.address], cUsdtAddr, sub1, 60n)).wait();
    const eF1 = await fhevm.createEncryptedInput(chAddr, charlie.address).add64(200n * ONE_USDT_6).encrypt();
    await (await clearinghouse.connect(charlie).fundCycleDefaultReserve(1, eF1.handles[0], eF1.inputProof)).wait();
    await (await clearinghouse.connect(alice).closeCycle(1)).wait();
    await time.increase(125);
    await (await clearinghouse.cancelExpiredCycle(1)).wait();
    await (await clearinghouse.connect(charlie).withdrawCycleDefaultReserve(1)).wait();
    expect(await fhevm.userDecryptEuint(FhevmType.euint64, await cUsdt.confidentialBalanceOf(charlie.address), cUsdtAddr, charlie)).to.equal(350n * ONE_USDT_6);
  });

  it("HB-23 PoC: blocks early waterfall confiscation in Phase 1 and preserves honest settlement window", async function () {
    const { usdt, cUsdt, clearinghouse, cUsdtAddr, chAddr } = await deployFixture();
    await fundAndWrap(usdt, cUsdt, cUsdtAddr, alice, 500n * ONE_USDT_18);
    await armOperator(cUsdt, chAddr, alice);
    const encM = await fhevm.createEncryptedInput(chAddr, alice.address).add64(400n * ONE_USDT_6).encrypt();
    await (await clearinghouse.connect(alice).postMargin(cUsdtAddr, false, encM.handles[0], encM.inputProof)).wait();

    const sub = (await time.latest()) + 3600;
    await (await clearinghouse.connect(alice).createCycleWithWindow([alice.address, bob.address], cUsdtAddr, sub, 1800n)).wait();
    await (await clearinghouse.connect(bob).optInToCycle(0)).wait();
    const ePay = await fhevm.createEncryptedInput(chAddr, alice.address).add64(100n * ONE_USDT_6).encrypt();
    await (await clearinghouse.connect(alice).submitEncryptedPayable(0, bob.address, ePay.handles[0], ePay.inputProof)).wait();
    await (await clearinghouse.connect(alice).closeCycle(0)).wait();

    // 0s after closeCycle (Phase 1 open): outsider AND alice BOTH revert SettlementWindowStillOpen!
    await expect(clearinghouse.connect(outsider).executeDefaultWaterfall(0, alice.address)).to.be.revertedWithCustomError(clearinghouse, "SettlementWindowStillOpen");
    await expect(clearinghouse.connect(alice).executeDefaultWaterfall(0, alice.address)).to.be.revertedWithCustomError(clearinghouse, "SettlementWindowStillOpen");

    // Honest Alice settles calmly during Phase 1 -> 400e6 margin stays 100% untouched!
    await (await clearinghouse.connect(alice).settleNetDeficit(0)).wait();
    const mHandles = await clearinghouse.getMyMarginHandles(cUsdtAddr, alice.address);
    expect(await fhevm.userDecryptEuint(FhevmType.euint64, mHandles.initialMarginHandle, chAddr, alice)).to.equal(400n * ONE_USDT_6);

    // Cycle 1: non-participant outsider rejected even in Phase 2; opted-in bob succeeds; Phase 3 rejects Waterfall
    const sub1 = (await time.latest()) + 3600;
    await (await clearinghouse.connect(alice).createCycleWithWindow([alice.address, bob.address], cUsdtAddr, sub1, 120n)).wait();
    await (await clearinghouse.connect(bob).optInToCycle(1)).wait();
    const ePay1 = await fhevm.createEncryptedInput(chAddr, alice.address).add64(50n * ONE_USDT_6).encrypt();
    await (await clearinghouse.connect(alice).submitEncryptedPayable(1, bob.address, ePay1.handles[0], ePay1.inputProof)).wait();
    await (await clearinghouse.connect(alice).closeCycle(1)).wait();
    await time.increase(125);
    await expect(clearinghouse.connect(outsider).executeDefaultWaterfall(1, alice.address)).to.be.revertedWithCustomError(clearinghouse, "NotParticipant");
    await time.increase(125);
    await expect(clearinghouse.connect(bob).executeDefaultWaterfall(1, alice.address)).to.be.revertedWithCustomError(clearinghouse, "WaterfallDeadlinePassed");
  });
});
