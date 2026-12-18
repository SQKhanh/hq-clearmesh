const { expect } = require("chai");
const { ethers, fhevm } = require("hardhat");
const { time } = require("@nomicfoundation/hardhat-network-helpers");
const { FhevmType } = require("@fhevm/hardhat-plugin");

const ONE_USDT_6 = 1_000_000n;
const ONE_USDT_18 = 1_000_000_000_000_000_000n;
const MAX_UINT64 = (1n << 64n) - 1n;

describe("ClearMeshClearinghouse FHEVM Suite", function () {
  let alice;
  let bob;
  let charlie;
  let dave;
  let eve;
  let outsider;

  async function deployFixture() {
    const signers = await ethers.getSigners();
    alice = signers[0];
    bob = signers[1];
    charlie = signers[2];
    dave = signers[3];
    eve = signers[4];
    outsider = signers[5];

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
      usdtAddr: await usdt.getAddress(),
      cUsdtAddr: await cUsdt.getAddress(),
      chAddr: await clearinghouse.getAddress(),
    };
  }

  async function fundAndWrap(usdt, cUsdt, cUsdtAddr, signer, amount18) {
    await (await usdt.faucet(signer.address, amount18)).wait();
    await (await usdt.connect(signer).approve(cUsdtAddr, amount18)).wait();
    await (await cUsdt.connect(signer).wrap(signer.address, amount18)).wait();
  }

  async function runSolventAudit(clearinghouse, cycleId) {
    const auditTx = await clearinghouse.requestCycleSolventAudit(cycleId);
    const auditRc = await auditTx.wait();
    const auditLog = auditRc.logs
      .map((l) => {
        try {
          return clearinghouse.interface.parseLog(l);
        } catch {
          return null;
        }
      })
      .find((p) => p && p.name === "CycleSolventAuditRequested");
    const auditHandle = auditLog.args[1];
    const pubDec = await fhevm.publicDecrypt([auditHandle]);
    return {
      clearSolvent: Boolean(pubDec.clearValues[auditHandle]),
      decryptionProof: pubDec.decryptionProof,
    };
  }

  it("initializes ZamaBscConfig coprocessor and enforces 18->6 decimal ERC-7984 wrap", async function () {
    const { usdt, cUsdt, clearinghouse, cUsdtAddr } = await deployFixture();
    await fhevm.assertCoprocessorInitialized(clearinghouse, "ClearMeshClearinghouse");
    await fhevm.assertCoprocessorInitialized(cUsdt, "ConfidentialUsdtMock");

    expect(await cUsdt.decimals()).to.equal(6);
    expect(await cUsdt.rate()).to.equal(1_000_000_000_000n);

    await fundAndWrap(usdt, cUsdt, cUsdtAddr, alice, 2_500n * ONE_USDT_18);
    const encBal = await cUsdt.confidentialBalanceOf(alice.address);
    const clearBal = await fhevm.userDecryptEuint(FhevmType.euint64, encBal, cUsdtAddr, alice);
    expect(clearBal).to.equal(2_500n * ONE_USDT_6);
  });

  it("enforces short-expiry setOperator TTL and instant revocation", async function () {
    const { cUsdt, chAddr } = await deployFixture();
    const now = await time.latest();
    const tooLong = now + 24 * 3600 + 600;
    await expect(cUsdt.connect(alice).setOperator(chAddr, tooLong)).to.be.revertedWithCustomError(
      cUsdt,
      "OperatorExpiryExceedsMaxTtl",
    );

    await (await cUsdt.connect(alice).setOperator(chAddr, now + 3600)).wait();
    expect(await cUsdt.isOperator(alice.address, chAddr)).to.equal(true);
    await time.increase(3605);
    expect(await cUsdt.isOperator(alice.address, chAddr)).to.equal(false);

    const now2 = await time.latest();
    await (await cUsdt.connect(alice).setOperator(chAddr, now2 + 1800)).wait();
    expect(await cUsdt.isOperator(alice.address, chAddr)).to.equal(true);
    await (await cUsdt.connect(alice).setOperator(chAddr, 0)).wait();
    expect(await cUsdt.isOperator(alice.address, chAddr)).to.equal(false);
  });

  it("executes 3-party netting, blocks premature CLOSED claims (HB-8), and settles PvP atomically", async function () {
    const { usdt, cUsdt, clearinghouse, cUsdtAddr, chAddr } = await deployFixture();
    await fundAndWrap(usdt, cUsdt, cUsdtAddr, alice, 5_000n * ONE_USDT_18);
    await fundAndWrap(usdt, cUsdt, cUsdtAddr, bob, 5_000n * ONE_USDT_18);
    await fundAndWrap(usdt, cUsdt, cUsdtAddr, charlie, 5_000n * ONE_USDT_18);

    const deadline = (await time.latest()) + 3600;
    await (
      await clearinghouse.connect(alice).createCycle(
        [alice.address, bob.address, charlie.address],
        cUsdtAddr,
        deadline,
      )
    ).wait();
    await (await clearinghouse.connect(bob).optInToCycle(0)).wait();
    await (await clearinghouse.connect(charlie).optInToCycle(0)).wait();

    const encAB = await fhevm
      .createEncryptedInput(chAddr, alice.address)
      .add64(10_000n * ONE_USDT_6)
      .encrypt();
    const rcAB = await (
      await clearinghouse
        .connect(alice)
        .submitEncryptedPayable(0, bob.address, encAB.handles[0], encAB.inputProof)
    ).wait();

    const encBC = await fhevm
      .createEncryptedInput(chAddr, bob.address)
      .add64(9_800n * ONE_USDT_6)
      .encrypt();
    const rcBC = await (
      await clearinghouse
        .connect(bob)
        .submitEncryptedPayable(0, charlie.address, encBC.handles[0], encBC.inputProof)
    ).wait();

    const encCA = await fhevm
      .createEncryptedInput(chAddr, charlie.address)
      .add64(9_500n * ONE_USDT_6)
      .encrypt();
    const rcCA = await (
      await clearinghouse
        .connect(charlie)
        .submitEncryptedPayable(0, alice.address, encCA.handles[0], encCA.inputProof)
    ).wait();

    const hcu1 = fhevm.computeTransactionHCU(rcAB);
    const hcu2 = fhevm.computeTransactionHCU(rcBC);
    const hcu3 = fhevm.computeTransactionHCU(rcCA);
    expect(hcu1.globalHCU).to.be.greaterThan(0);
    expect(hcu2.globalHCU).to.equal(hcu3.globalHCU);

    // HB-8b: EdgeCommitment.accepted is true and ACL-restricted strictly to debtor & creditor
    const edges = await clearinghouse.getEdgeCommitments(0);
    expect(await fhevm.userDecryptEbool(edges[0].accepted, chAddr, alice)).to.equal(true);
    expect(await fhevm.userDecryptEbool(edges[0].accepted, chAddr, bob)).to.equal(true);
    await expect(fhevm.userDecryptEbool(edges[0].accepted, chAddr, outsider)).to.be.rejected;

    await (await clearinghouse.connect(alice).closeCycle(0)).wait();
    const posA = await clearinghouse.getMyHandles(0, alice.address);
    const posB = await clearinghouse.getMyHandles(0, bob.address);
    const posC = await clearinghouse.getMyHandles(0, charlie.address);

    expect(await clearinghouse.isHandleAllowed(posA.netAmountHandle, alice.address)).to.equal(true);
    expect(await clearinghouse.isHandleAllowed(posA.netAmountHandle, bob.address)).to.equal(false);
    expect(await clearinghouse.isHandlePubliclyDecryptable(posA.netAmountHandle)).to.equal(false);

    expect(
      await fhevm.userDecryptEuint(FhevmType.euint64, posA.netAmountHandle, chAddr, alice),
    ).to.equal(500n * ONE_USDT_6);
    expect(await fhevm.userDecryptEbool(posA.isCreditorHandle, chAddr, alice)).to.equal(false);
    expect(
      await fhevm.userDecryptEuint(FhevmType.euint64, posB.netAmountHandle, chAddr, bob),
    ).to.equal(200n * ONE_USDT_6);
    expect(
      await fhevm.userDecryptEuint(FhevmType.euint64, posC.netAmountHandle, chAddr, charlie),
    ).to.equal(300n * ONE_USDT_6);
    await expect(
      fhevm.userDecryptEuint(FhevmType.euint64, posA.netAmountHandle, chAddr, bob),
    ).to.be.rejected;

    // HB-8a: claimNetSurplus MUST revert while cycle is CLOSED (pre-finalization)
    await expect(clearinghouse.connect(bob).claimNetSurplus(0)).to.be.revertedWithCustomError(
      clearinghouse,
      "WrongCycleState",
    );

    const opExpiry = (await time.latest()) + 900;
    await (await cUsdt.connect(alice).setOperator(chAddr, opExpiry)).wait();
    await (await clearinghouse.connect(alice).settleNetDeficit(0)).wait();
    await (await clearinghouse.connect(alice).settleNetDeficit(0)).wait();

    const audit = await runSolventAudit(clearinghouse, 0);
    expect(audit.clearSolvent).to.equal(true);
    await (await clearinghouse.finalizeCycle(0, audit.clearSolvent, audit.decryptionProof)).wait();

    // After SETTLED, creditors claim full net surpluses atomically
    await (await clearinghouse.connect(bob).claimNetSurplus(0)).wait();
    await (await clearinghouse.connect(charlie).claimNetSurplus(0)).wait();
    await (await clearinghouse.connect(bob).claimNetSurplus(0)).wait();

    const finalA = await fhevm.userDecryptEuint(
      FhevmType.euint64,
      await cUsdt.confidentialBalanceOf(alice.address),
      cUsdtAddr,
      alice,
    );
    const finalB = await fhevm.userDecryptEuint(
      FhevmType.euint64,
      await cUsdt.confidentialBalanceOf(bob.address),
      cUsdtAddr,
      bob,
    );
    const finalC = await fhevm.userDecryptEuint(
      FhevmType.euint64,
      await cUsdt.confidentialBalanceOf(charlie.address),
      cUsdtAddr,
      charlie,
    );
    expect(finalA).to.equal(4_500n * ONE_USDT_6);
    expect(finalB).to.equal(5_200n * ONE_USDT_6);
    expect(finalC).to.equal(5_300n * ONE_USDT_6);
    await expect(clearinghouse.connect(alice).settleNetDeficit(0)).to.be.revertedWithCustomError(
      clearinghouse,
      "WrongCycleState",
    );
  });

  it("HB-7 PoC: prevents multi-debtor euint64 totalDeficit wrap from settling an insolvent cycle", async function () {
    const { cUsdtAddr, clearinghouse, chAddr } = await deployFixture();
    const deadline = (await time.latest()) + 3600;
    await (
      await clearinghouse.createCycle(
        [alice.address, bob.address, charlie.address, dave.address],
        cUsdtAddr,
        deadline,
      )
    ).wait();
    for (const s of [bob, charlie, dave]) {
      await (await clearinghouse.connect(s).optInToCycle(0)).wait();
    }

    // PoC: alice -> charlie: 2^64 - 1, bob -> dave: 1 => sum wraps mod 2^64 to 0!
    const enc1 = await fhevm
      .createEncryptedInput(chAddr, alice.address)
      .add64(MAX_UINT64)
      .encrypt();
    await (
      await clearinghouse
        .connect(alice)
        .submitEncryptedPayable(0, charlie.address, enc1.handles[0], enc1.inputProof)
    ).wait();

    const enc2 = await fhevm.createEncryptedInput(chAddr, bob.address).add64(1n).encrypt();
    await (
      await clearinghouse
        .connect(bob)
        .submitEncryptedPayable(0, dave.address, enc2.handles[0], enc2.inputProof)
    ).wait();

    await (await clearinghouse.closeCycle(0)).wait();

    // Neither debtor paid 0 cUSDT -> deficitOverflow flag blocks solvent audit!
    const audit = await runSolventAudit(clearinghouse, 0);
    expect(audit.clearSolvent).to.equal(false);
    await expect(
      clearinghouse.finalizeCycle(0, audit.clearSolvent, audit.decryptionProof),
    ).to.be.revertedWithCustomError(clearinghouse, "CycleNotSolvent");
  });

  it("HB-8 PoC: blocks multi-debtor bank-run when only one debtor settles before full solvency", async function () {
    const { usdt, cUsdt, clearinghouse, cUsdtAddr, chAddr } = await deployFixture();
    await fundAndWrap(usdt, cUsdt, cUsdtAddr, alice, 2_000n * ONE_USDT_18);
    await fundAndWrap(usdt, cUsdt, cUsdtAddr, bob, 2_000n * ONE_USDT_18);

    const deadline = (await time.latest()) + 3600;
    await (
      await clearinghouse.createCycle(
        [alice.address, bob.address, charlie.address, dave.address],
        cUsdtAddr,
        deadline,
      )
    ).wait();
    for (const s of [bob, charlie, dave]) {
      await (await clearinghouse.connect(s).optInToCycle(0)).wait();
    }

    const e1 = await fhevm
      .createEncryptedInput(chAddr, alice.address)
      .add64(500n * ONE_USDT_6)
      .encrypt();
    await (
      await clearinghouse
        .connect(alice)
        .submitEncryptedPayable(0, charlie.address, e1.handles[0], e1.inputProof)
    ).wait();

    const e2 = await fhevm
      .createEncryptedInput(chAddr, bob.address)
      .add64(500n * ONE_USDT_6)
      .encrypt();
    await (
      await clearinghouse
        .connect(bob)
        .submitEncryptedPayable(0, dave.address, e2.handles[0], e2.inputProof)
    ).wait();

    await (await clearinghouse.closeCycle(0)).wait();

    // Alice settles $500 while Bob has NOT settled yet
    const exp = (await time.latest()) + 900;
    await (await cUsdt.connect(alice).setOperator(chAddr, exp)).wait();
    await (await clearinghouse.connect(alice).settleNetDeficit(0)).wait();

    // Bank-run blocked: Dave cannot drain Alice's $500 before Bob pays
    await expect(clearinghouse.connect(dave).claimNetSurplus(0)).to.be.revertedWithCustomError(
      clearinghouse,
      "WrongCycleState",
    );
    const partialAudit = await runSolventAudit(clearinghouse, 0);
    expect(partialAudit.clearSolvent).to.equal(false);
    await expect(
      clearinghouse.finalizeCycle(0, partialAudit.clearSolvent, partialAudit.decryptionProof),
    ).to.be.revertedWithCustomError(clearinghouse, "CycleNotSolvent");

    // Once Bob also settles $500, full audit passes and both creditors claim 100%
    await (await cUsdt.connect(bob).setOperator(chAddr, exp)).wait();
    await (await clearinghouse.connect(bob).settleNetDeficit(0)).wait();
    const fullAudit = await runSolventAudit(clearinghouse, 0);
    expect(fullAudit.clearSolvent).to.equal(true);
    await (
      await clearinghouse.finalizeCycle(0, fullAudit.clearSolvent, fullAudit.decryptionProof)
    ).wait();

    await (await clearinghouse.connect(charlie).claimNetSurplus(0)).wait();
    await (await clearinghouse.connect(dave).claimNetSurplus(0)).wait();
    const balC = await fhevm.userDecryptEuint(
      FhevmType.euint64,
      await cUsdt.confidentialBalanceOf(charlie.address),
      cUsdtAddr,
      charlie,
    );
    const balD = await fhevm.userDecryptEuint(
      FhevmType.euint64,
      await cUsdt.confidentialBalanceOf(dave.address),
      cUsdtAddr,
      dave,
    );
    expect(balC).to.equal(500n * ONE_USDT_6);
    expect(balD).to.equal(500n * ONE_USDT_6);
  });

  it("maintains O(1) HCU per payable and records private overflow acceptance (HB-1/HB-8b)", async function () {
    const { cUsdt, clearinghouse, cUsdtAddr, chAddr } = await deployFixture();
    const deadline = (await time.latest()) + 3600;
    await (
      await clearinghouse.createCycle(
        [alice.address, bob.address, charlie.address, dave.address, eve.address],
        cUsdtAddr,
        deadline,
      )
    ).wait();
    for (const s of [bob, charlie, dave, eve]) {
      await (await clearinghouse.connect(s).optInToCycle(0)).wait();
    }

    const hcus = [];
    for (const [from, to, amt] of [
      [alice, bob, 1_000n * ONE_USDT_6],
      [bob, charlie, 1_200n * ONE_USDT_6],
      [charlie, dave, 900n * ONE_USDT_6],
      [dave, eve, 1_100n * ONE_USDT_6],
    ]) {
      const enc = await fhevm.createEncryptedInput(chAddr, from.address).add64(amt).encrypt();
      const rc = await (
        await clearinghouse
          .connect(from)
          .submitEncryptedPayable(0, to.address, enc.handles[0], enc.inputProof)
      ).wait();
      hcus.push(fhevm.computeTransactionHCU(rc).globalHCU);
    }
    expect(hcus[1]).to.equal(hcus[2]);
    expect(hcus[2]).to.equal(hcus[3]);

    // Cycle 1: overflow edge sets EdgeCommitment.accepted = false and guards accumulators
    await (
      await clearinghouse.createCycle([alice.address, bob.address], cUsdtAddr, deadline)
    ).wait();
    await (await clearinghouse.connect(bob).optInToCycle(1)).wait();
    const nearMax = MAX_UINT64 - 10n;
    const enc1 = await fhevm.createEncryptedInput(chAddr, alice.address).add64(nearMax).encrypt();
    await (
      await clearinghouse
        .connect(alice)
        .submitEncryptedPayable(1, bob.address, enc1.handles[0], enc1.inputProof)
    ).wait();
    const enc2 = await fhevm.createEncryptedInput(chAddr, alice.address).add64(20n).encrypt();
    await (
      await clearinghouse
        .connect(alice)
        .submitEncryptedPayable(1, bob.address, enc2.handles[0], enc2.inputProof)
    ).wait();

    const c1Edges = await clearinghouse.getEdgeCommitments(1);
    expect(await fhevm.userDecryptEbool(c1Edges[0].accepted, chAddr, alice)).to.equal(true);
    expect(await fhevm.userDecryptEbool(c1Edges[1].accepted, chAddr, alice)).to.equal(false);
    expect(await fhevm.userDecryptEbool(c1Edges[1].accepted, chAddr, bob)).to.equal(false);
    expect(await clearinghouse.isHandlePubliclyDecryptable(c1Edges[1].handle)).to.equal(false);

    // Wrong-cycle & expired operator checks
    await expect(clearinghouse.connect(alice).settleNetDeficit(1)).to.be.revertedWithCustomError(
      clearinghouse,
      "WrongCycleState",
    );
    await (await clearinghouse.closeCycle(1)).wait();
    const now = await time.latest();
    await (await cUsdt.connect(alice).setOperator(chAddr, now + 60)).wait();
    await time.increase(65);
    await expect(clearinghouse.connect(alice).settleNetDeficit(1)).to.be.revertedWithCustomError(
      clearinghouse,
      "OperatorExpiredOrNotApproved",
    );
  });
});
