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

    const validUntil = now + 3600;
    await (await cUsdt.connect(alice).setOperator(chAddr, validUntil)).wait();
    expect(await cUsdt.isOperator(alice.address, chAddr)).to.equal(true);

    await time.increase(3605);
    expect(await cUsdt.isOperator(alice.address, chAddr)).to.equal(false);

    const now2 = await time.latest();
    await (await cUsdt.connect(alice).setOperator(chAddr, now2 + 1800)).wait();
    expect(await cUsdt.isOperator(alice.address, chAddr)).to.equal(true);
    await (await cUsdt.connect(alice).setOperator(chAddr, 0)).wait();
    expect(await cUsdt.isOperator(alice.address, chAddr)).to.equal(false);
  });

  it("executes full 3-party multilateral netting, zero-sum settlement, and ACL isolation", async function () {
    const { usdt, cUsdt, clearinghouse, cUsdtAddr, chAddr } = await deployFixture();

    await fundAndWrap(usdt, cUsdt, cUsdtAddr, alice, 5_000n * ONE_USDT_18);
    await fundAndWrap(usdt, cUsdt, cUsdtAddr, bob, 5_000n * ONE_USDT_18);
    await fundAndWrap(usdt, cUsdt, cUsdtAddr, charlie, 5_000n * ONE_USDT_18);

    const deadline = (await time.latest()) + 3600;
    await (
      await clearinghouse.connect(alice).createCycle(
        [
          alice.address,
          bob.address,
          charlie.address,
        ],
        cUsdtAddr,
        deadline,
      )
    ).wait();

    // A -> B: $10,000 | B -> C: $9,800 | C -> A: $9,500
    // Nets: A = -$500 (deficit), B = +$200 (surplus), C = +$300 (surplus)
    const encAB = await fhevm
      .createEncryptedInput(chAddr, alice.address)
      .add64(10_000n * ONE_USDT_6)
      .encrypt();
    const txAB = await clearinghouse
      .connect(alice)
      .submitEncryptedPayable(0, bob.address, encAB.handles[0], encAB.inputProof);
    const rcAB = await txAB.wait();

    const encBC = await fhevm
      .createEncryptedInput(chAddr, bob.address)
      .add64(9_800n * ONE_USDT_6)
      .encrypt();
    const txBC = await clearinghouse
      .connect(bob)
      .submitEncryptedPayable(0, charlie.address, encBC.handles[0], encBC.inputProof);
    const rcBC = await txBC.wait();

    const encCA = await fhevm
      .createEncryptedInput(chAddr, charlie.address)
      .add64(9_500n * ONE_USDT_6)
      .encrypt();
    const txCA = await clearinghouse
      .connect(charlie)
      .submitEncryptedPayable(0, alice.address, encCA.handles[0], encCA.inputProof);
    const rcCA = await txCA.wait();

    // Verify O(1) HCU cost consistency across edges
    const hcu1 = fhevm.computeTransactionHCU(rcAB);
    const hcu2 = fhevm.computeTransactionHCU(rcBC);
    const hcu3 = fhevm.computeTransactionHCU(rcCA);
    expect(hcu1.globalHCU).to.be.greaterThan(0);
    expect(hcu2.globalHCU).to.be.greaterThan(0);
    expect(hcu3.globalHCU).to.equal(hcu2.globalHCU);

    // Mid-cycle inflow is NOT exposed to Bob (HB-4), and Bob cannot decrypt Alice's edge
    const aliceMidHandles = await clearinghouse.getMyHandles(0, alice.address);
    const bobMidHandles = await clearinghouse.getMyHandles(0, bob.address);
    expect(await clearinghouse.isHandleAllowed(bobMidHandles.inflowHandle, bob.address)).to.equal(
      false,
    );
    expect(await clearinghouse.isHandleAllowed(aliceMidHandles.outflowHandle, bob.address)).to.equal(
      false,
    );

    // Close cycle
    await (await clearinghouse.connect(alice).closeCycle(0)).wait();

    const posA = await clearinghouse.getMyHandles(0, alice.address);
    const posB = await clearinghouse.getMyHandles(0, bob.address);
    const posC = await clearinghouse.getMyHandles(0, charlie.address);

    expect(await clearinghouse.isHandleAllowed(posA.netAmountHandle, alice.address)).to.equal(true);
    expect(await clearinghouse.isHandleAllowed(posA.netAmountHandle, bob.address)).to.equal(false);
    expect(await clearinghouse.isHandleAllowed(posA.netAmountHandle, outsider.address)).to.equal(
      false,
    );
    expect(await clearinghouse.isHandlePubliclyDecryptable(posA.netAmountHandle)).to.equal(false);
    expect(await clearinghouse.isHandlePubliclyDecryptable(aliceMidHandles.outflowHandle)).to.equal(
      false,
    );

    const netA = await fhevm.userDecryptEuint(FhevmType.euint64, posA.netAmountHandle, chAddr, alice);
    const isCredA = await fhevm.userDecryptEbool(posA.isCreditorHandle, chAddr, alice);
    const netB = await fhevm.userDecryptEuint(FhevmType.euint64, posB.netAmountHandle, chAddr, bob);
    const isCredB = await fhevm.userDecryptEbool(posB.isCreditorHandle, chAddr, bob);
    const netC = await fhevm.userDecryptEuint(
      FhevmType.euint64,
      posC.netAmountHandle,
      chAddr,
      charlie,
    );
    const isCredC = await fhevm.userDecryptEbool(posC.isCreditorHandle, chAddr, charlie);

    expect(netA).to.equal(500n * ONE_USDT_6);
    expect(isCredA).to.equal(false);
    expect(netB).to.equal(200n * ONE_USDT_6);
    expect(isCredB).to.equal(true);
    expect(netC).to.equal(300n * ONE_USDT_6);
    expect(isCredC).to.equal(true);

    // Outsider decryption MUST fail
    await expect(
      fhevm.userDecryptEuint(FhevmType.euint64, posA.netAmountHandle, chAddr, bob),
    ).to.be.rejected;

    // Unbacked claim before debtor settles pays 0 and preserves Bob's full surplus claim
    await (await clearinghouse.connect(bob).claimNetSurplus(0)).wait();
    const bobBalBeforeSettle = await fhevm.userDecryptEuint(
      FhevmType.euint64,
      await cUsdt.confidentialBalanceOf(bob.address),
      cUsdtAddr,
      bob,
    );
    expect(bobBalBeforeSettle).to.equal(5_000n * ONE_USDT_6);

    // Alice grants short-expiry operator and settles exact net deficit ($500)
    const opExpiry = (await time.latest()) + 900;
    await (await cUsdt.connect(alice).setOperator(chAddr, opExpiry)).wait();
    await (await clearinghouse.connect(alice).settleNetDeficit(0)).wait();

    // Double-settle in CLOSED state is idempotent (transfers 0 extra)
    await (await clearinghouse.connect(alice).settleNetDeficit(0)).wait();

    // Bob and Charlie claim net surpluses ($200 and $300)
    await (await clearinghouse.connect(bob).claimNetSurplus(0)).wait();
    await (await clearinghouse.connect(charlie).claimNetSurplus(0)).wait();
    // Double-claim is idempotent (transfers 0 extra)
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
    expect(finalA + finalB + finalC).to.equal(15_000n * ONE_USDT_6);

    // Finalize cycle via public 1-bit solvent proof -> SETTLED blocks further settles
    const auditTx = await clearinghouse.requestCycleSolventAudit(0);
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
    const clearSolvent = Boolean(pubDec.clearValues[auditHandle]);
    expect(clearSolvent).to.equal(true);
    await (
      await clearinghouse.finalizeCycle(0, clearSolvent, pubDec.decryptionProof)
    ).wait();

    await expect(clearinghouse.connect(alice).settleNetDeficit(0)).to.be.revertedWithCustomError(
      clearinghouse,
      "WrongCycleState",
    );
  });

  it("maintains O(1) HCU per payable across 3-party vs 5-party cycles", async function () {
    const { cUsdtAddr, clearinghouse, chAddr } = await deployFixture();
    const deadline = (await time.latest()) + 3600;
    await (
      await clearinghouse.createCycle(
        [
          alice.address,
          bob.address,
          charlie.address,
          dave.address,
          eve.address,
        ],
        cUsdtAddr,
        deadline,
      )
    ).wait();

    const hcus = [];
    const pairs = [
      [alice, bob, 1_000n * ONE_USDT_6],
      [bob, charlie, 1_200n * ONE_USDT_6],
      [charlie, dave, 900n * ONE_USDT_6],
      [dave, eve, 1_100n * ONE_USDT_6],
      [eve, alice, 800n * ONE_USDT_6],
    ];
    for (const [from, to, amt] of pairs) {
      const enc = await fhevm.createEncryptedInput(chAddr, from.address).add64(amt).encrypt();
      const tx = await clearinghouse
        .connect(from)
        .submitEncryptedPayable(0, to.address, enc.handles[0], enc.inputProof);
      const rc = await tx.wait();
      hcus.push(fhevm.computeTransactionHCU(rc).globalHCU);
    }
    console.info("    Observed submitEncryptedPayable globalHCU per edge:", hcus);
    expect(hcus[0]).to.be.greaterThan(0);
    expect(hcus[1]).to.be.greaterThan(0);
    expect(hcus[1]).to.equal(hcus[2]);
    expect(hcus[2]).to.equal(hcus[3]);
    expect(hcus[3]).to.equal(hcus[4]);
  });

  it("guards against euint64 overflow atomically (HB-1), wrong-cycle, expired operator, and ACL spoofing", async function () {
    const { cUsdt, clearinghouse, cUsdtAddr, chAddr } = await deployFixture();
    const deadline = (await time.latest()) + 3600;

    await expect(
      clearinghouse.createCycle([alice.address, alice.address], cUsdtAddr, deadline),
    ).to.be.revertedWithCustomError(clearinghouse, "DuplicateParticipant");

    await (
      await clearinghouse.createCycle([alice.address, bob.address], cUsdtAddr, deadline)
    ).wait();

    // Wrong-cycle: cannot settle or claim before closeCycle
    await expect(clearinghouse.connect(alice).settleNetDeficit(0)).to.be.revertedWithCustomError(
      clearinghouse,
      "WrongCycleState",
    );
    await expect(clearinghouse.connect(alice).claimNetSurplus(0)).to.be.revertedWithCustomError(
      clearinghouse,
      "WrongCycleState",
    );

    // Self-obligation rejected
    const encSelf = await fhevm.createEncryptedInput(chAddr, alice.address).add64(100n).encrypt();
    await expect(
      clearinghouse
        .connect(alice)
        .submitEncryptedPayable(0, alice.address, encSelf.handles[0], encSelf.inputProof),
    ).to.be.revertedWithCustomError(clearinghouse, "SelfObligationNotAllowed");

    // Non-participant rejected
    const encOut = await fhevm.createEncryptedInput(chAddr, outsider.address).add64(100n).encrypt();
    await expect(
      clearinghouse
        .connect(outsider)
        .submitEncryptedPayable(0, alice.address, encOut.handles[0], encOut.inputProof),
    ).to.be.revertedWithCustomError(clearinghouse, "NotParticipant");

    // Overflow guard HB-1: A->B (MAX_UINT64 - 10), then A->B (20) must roll back BOTH accumulators
    const nearMax = MAX_UINT64 - 10n;
    const enc1 = await fhevm.createEncryptedInput(chAddr, alice.address).add64(nearMax).encrypt();
    await (
      await clearinghouse
        .connect(alice)
        .submitEncryptedPayable(0, bob.address, enc1.handles[0], enc1.inputProof)
    ).wait();

    const enc2 = await fhevm.createEncryptedInput(chAddr, alice.address).add64(20n).encrypt();
    await (
      await clearinghouse
        .connect(alice)
        .submitEncryptedPayable(0, bob.address, enc2.handles[0], enc2.inputProof)
    ).wait();

    // Unpermitted handle reuse fails FHE.isSenderAllowed check
    const handlesA = await clearinghouse.getMyHandles(0, alice.address);
    await expect(
      clearinghouse.connect(bob).submitApprovedPayable(0, alice.address, handlesA.outflowHandle),
    ).to.be.revertedWithCustomError(clearinghouse, "SenderNotAllowed");

    await (await clearinghouse.connect(alice).closeCycle(0)).wait();
    const posA = await clearinghouse.getMyHandles(0, alice.address);
    const posB = await clearinghouse.getMyHandles(0, bob.address);
    const netA = await fhevm.userDecryptEuint(FhevmType.euint64, posA.netAmountHandle, chAddr, alice);
    const netB = await fhevm.userDecryptEuint(FhevmType.euint64, posB.netAmountHandle, chAddr, bob);
    expect(netA).to.equal(nearMax);
    expect(netB).to.equal(nearMax);

    // Expired/missing operator reverts settleNetDeficit
    await expect(clearinghouse.connect(alice).settleNetDeficit(0)).to.be.revertedWithCustomError(
      clearinghouse,
      "OperatorExpiredOrNotApproved",
    );
    const now = await time.latest();
    await (await cUsdt.connect(alice).setOperator(chAddr, now + 60)).wait();
    await time.increase(65);
    await expect(clearinghouse.connect(alice).settleNetDeficit(0)).to.be.revertedWithCustomError(
      clearinghouse,
      "OperatorExpiredOrNotApproved",
    );
  });
});
