const { expect } = require("chai");
const { ethers, fhevm } = require("hardhat");
const { time } = require("@nomicfoundation/hardhat-network-helpers");
const { FhevmType } = require("@fhevm/hardhat-plugin");

const ONE_USDT_6 = 1_000_000n;
const ONE_USDT_18 = 1_000_000_000_000_000_000n;
const MAX_UINT64 = (1n << 64n) - 1n;

describe("ClearMesh HB-11 Escrow Refund & HB-12 ebool ACL Suite", function () {
  let alice;
  let bob;
  let charlie;
  let dave;
  let outsider;

  async function deployFixture() {
    const signers = await ethers.getSigners();
    [alice, bob, charlie, dave, , outsider] = signers;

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

  it("HB-11 PoC: recovers honest debtor escrow via cancelExpiredCycle & refundCancelledDeposit", async function () {
    const { usdt, cUsdt, clearinghouse, cUsdtAddr, chAddr } = await deployFixture();
    await fundAndWrap(usdt, cUsdt, cUsdtAddr, bob, 10n * ONE_USDT_18);

    const subDeadline = (await time.latest()) + 3600;
    const settlementWindow = 1800n;
    await (
      await clearinghouse.createCycleWithWindow(
        [alice.address, bob.address, charlie.address, dave.address],
        cUsdtAddr,
        subDeadline,
        settlementWindow,
      )
    ).wait();
    for (const s of [bob, charlie, dave]) {
      await (await clearinghouse.connect(s).optInToCycle(0)).wait();
    }

    // Alice (0 balance) submits MAX_UINT64 - 5 to Charlie; honest Bob submits 10 cUSDT to Dave -> totalDeficit overflows!
    const eAlice = await fhevm.createEncryptedInput(chAddr, alice.address).add64(MAX_UINT64 - 5n).encrypt();
    await (
      await clearinghouse.connect(alice).submitEncryptedPayable(0, charlie.address, eAlice.handles[0], eAlice.inputProof)
    ).wait();

    const eBob = await fhevm.createEncryptedInput(chAddr, bob.address).add64(10n * ONE_USDT_6).encrypt();
    await (
      await clearinghouse.connect(bob).submitEncryptedPayable(0, dave.address, eBob.handles[0], eBob.inputProof)
    ).wait();

    await (await clearinghouse.closeCycle(0)).wait();
    const deadlines = await clearinghouse.getCycleDeadlines(0);
    expect(deadlines.settlementWindow).to.equal(settlementWindow);
    expect(deadlines.settlementDeadline).to.be.greaterThan(0n);

    // Cannot cancel before waterfallDeadline
    await expect(clearinghouse.cancelExpiredCycle(0)).to.be.revertedWithCustomError(
      clearinghouse,
      "WaterfallDeadlineNotReached",
    );

    // Honest Bob settles 10 cUSDT into clearinghouse escrow
    const opExpiry = (await time.latest()) + 7200;
    await (await cUsdt.connect(bob).setOperator(chAddr, opExpiry)).wait();
    await (await clearinghouse.connect(bob).settleNetDeficit(0)).wait();

    const bobBalDuringEscrow = await fhevm.userDecryptEuint(
      FhevmType.euint64,
      await cUsdt.confidentialBalanceOf(bob.address),
      cUsdtAddr,
      bob,
    );
    expect(bobBalDuringEscrow).to.equal(0n);

    const bobDepositHandle = await clearinghouse.getMyDepositHandle(0, bob.address);
    expect(await clearinghouse.isHandleAllowed(bobDepositHandle, bob.address)).to.equal(true);
    expect(await clearinghouse.isHandleAllowed(bobDepositHandle, alice.address)).to.equal(false);
    expect(
      await fhevm.userDecryptEuint(FhevmType.euint64, bobDepositHandle, chAddr, bob),
    ).to.equal(10n * ONE_USDT_6);

    await expect(clearinghouse.connect(charlie).claimNetSurplus(0)).to.be.revertedWithCustomError(
      clearinghouse,
      "WrongCycleState",
    );

    // Advance past settlementDeadline -> settleNetDeficit rejected, Phase 2 still before waterfallDeadline; then past waterfallDeadline -> CANCELLED
    await time.increase(1805);
    await (await cUsdt.connect(alice).setOperator(chAddr, (await time.latest()) + 3600)).wait();
    await expect(clearinghouse.connect(alice).settleNetDeficit(0)).to.be.revertedWithCustomError(
      clearinghouse,
      "SettlementDeadlinePassed",
    );
    await expect(clearinghouse.cancelExpiredCycle(0)).to.be.revertedWithCustomError(
      clearinghouse,
      "WaterfallDeadlineNotReached",
    );
    await time.increase(1805);

    await expect(clearinghouse.cancelExpiredCycle(0)).to.emit(clearinghouse, "CycleCancelled");
    const metaAfterCancel = await clearinghouse.getCycleMeta(0);
    expect(metaAfterCancel[3]).to.equal(3n); // CycleState.CANCELLED

    // Mutual exclusion: finalizeCycle, requestCycleSolventAudit, claimNetSurplus, cancelExpiredCycle revert
    await expect(clearinghouse.requestCycleSolventAudit(0)).to.be.revertedWithCustomError(
      clearinghouse,
      "WrongCycleState",
    );
    await expect(clearinghouse.finalizeCycle(0, true, "0x")).to.be.revertedWithCustomError(
      clearinghouse,
      "WrongCycleState",
    );
    await expect(clearinghouse.connect(charlie).claimNetSurplus(0)).to.be.revertedWithCustomError(
      clearinghouse,
      "WrongCycleState",
    );

    // Bob recovers exact 10 cUSDT; second refund is idempotent (transfers 0)
    await (await clearinghouse.connect(bob).refundCancelledDeposit(0)).wait();
    const bobRecovered = await fhevm.userDecryptEuint(
      FhevmType.euint64,
      await cUsdt.confidentialBalanceOf(bob.address),
      cUsdtAddr,
      bob,
    );
    expect(bobRecovered).to.equal(10n * ONE_USDT_6);

    await (await clearinghouse.connect(bob).refundCancelledDeposit(0)).wait();
    const bobAfterDoubleRefund = await fhevm.userDecryptEuint(
      FhevmType.euint64,
      await cUsdt.confidentialBalanceOf(bob.address),
      cUsdtAddr,
      bob,
    );
    expect(bobAfterDoubleRefund).to.equal(10n * ONE_USDT_6);

    // Alice paid 0 -> refundCancelledDeposit transfers 0 without disturbing anything; outsider reverts
    await (await clearinghouse.connect(alice).refundCancelledDeposit(0)).wait();
    expect(
      await fhevm.userDecryptEuint(
        FhevmType.euint64,
        await cUsdt.confidentialBalanceOf(alice.address),
        cUsdtAddr,
        alice,
      ),
    ).to.equal(0n);
    await expect(clearinghouse.connect(outsider).refundCancelledDeposit(0)).to.be.revertedWithCustomError(
      clearinghouse,
      "NotParticipant",
    );
  });

  it("HB-11b: handles retry-after-insufficient settleNetDeficit before expiry refund", async function () {
    const { usdt, cUsdt, clearinghouse, cUsdtAddr, chAddr } = await deployFixture();
    await fundAndWrap(usdt, cUsdt, cUsdtAddr, bob, 4n * ONE_USDT_18);

    const deadline = (await time.latest()) + 3600;
    await (await clearinghouse.createCycle([alice.address, bob.address, charlie.address], cUsdtAddr, deadline)).wait();
    await (await clearinghouse.connect(bob).optInToCycle(0)).wait();
    await (await clearinghouse.connect(charlie).optInToCycle(0)).wait();

    const eBob = await fhevm.createEncryptedInput(chAddr, bob.address).add64(10n * ONE_USDT_6).encrypt();
    await (
      await clearinghouse.connect(bob).submitEncryptedPayable(0, charlie.address, eBob.handles[0], eBob.inputProof)
    ).wait();
    const eAlice = await fhevm.createEncryptedInput(chAddr, alice.address).add64(10n * ONE_USDT_6).encrypt();
    await (
      await clearinghouse.connect(alice).submitEncryptedPayable(0, charlie.address, eAlice.handles[0], eAlice.inputProof)
    ).wait();

    await (await clearinghouse.closeCycle(0)).wait();
    const opExpiry = (await time.latest()) + 7200;
    await (await cUsdt.connect(bob).setOperator(chAddr, opExpiry)).wait();

    // First attempt with only 4 cUSDT transfers 0; then top up +6 cUSDT and retry
    await (await clearinghouse.connect(bob).settleNetDeficit(0)).wait();
    await fundAndWrap(usdt, cUsdt, cUsdtAddr, bob, 6n * ONE_USDT_18);
    await (await clearinghouse.connect(bob).settleNetDeficit(0)).wait();

    // Alice defaults, waterfallDeadline expires (2 * 3600s) -> Bob recovers full 10 cUSDT
    await time.increase(7205);
    await (await clearinghouse.cancelExpiredCycle(0)).wait();
    await (await clearinghouse.connect(bob).refundCancelledDeposit(0)).wait();

    expect(
      await fhevm.userDecryptEuint(
        FhevmType.euint64,
        await cUsdt.confidentialBalanceOf(bob.address),
        cUsdtAddr,
        bob,
      ),
    ).to.equal(10n * ONE_USDT_6);
  });

  it("HB-12 PoC: inspects ACL & public-decrypt on both ebool and euint64 handles without InvalidHandleType revert", async function () {
    const { cUsdtAddr, clearinghouse, chAddr } = await deployFixture();
    const deadline = (await time.latest()) + 3600;
    await (await clearinghouse.createCycle([alice.address, bob.address], cUsdtAddr, deadline)).wait();
    await (await clearinghouse.connect(bob).optInToCycle(0)).wait();

    const nearMax = MAX_UINT64 - 10n;
    const e1 = await fhevm.createEncryptedInput(chAddr, alice.address).add64(nearMax).encrypt();
    await (
      await clearinghouse.connect(alice).submitEncryptedPayable(0, bob.address, e1.handles[0], e1.inputProof)
    ).wait();
    const e2 = await fhevm.createEncryptedInput(chAddr, alice.address).add64(25n).encrypt();
    await (
      await clearinghouse.connect(alice).submitEncryptedPayable(0, bob.address, e2.handles[0], e2.inputProof)
    ).wait();
    await (await clearinghouse.closeCycle(0)).wait();

    const edges = await clearinghouse.getEdgeCommitments(0);
    // ebool accepted handle works via generic bytes32 AND typed ebool helpers
    expect(await clearinghouse.isHandleAllowed(edges[1].accepted, alice.address)).to.equal(true);
    expect(await clearinghouse.isHandleAllowed(edges[1].accepted, bob.address)).to.equal(true);
    expect(await clearinghouse.isHandleAllowed(edges[1].accepted, outsider.address)).to.equal(false);
    expect(await clearinghouse.isHandlePubliclyDecryptable(edges[1].accepted)).to.equal(false);

    expect(await clearinghouse.isBoolHandleAllowed(edges[1].accepted, bob.address)).to.equal(true);
    expect(await clearinghouse.isBoolHandleAllowed(edges[1].accepted, outsider.address)).to.equal(false);
    expect(await clearinghouse.isBoolHandlePubliclyDecryptable(edges[1].accepted)).to.equal(false);

    // Net position ebool isCreditorHandle and euint64 edge handle both work cleanly
    const handlesA = await clearinghouse.getMyHandles(0, alice.address);
    expect(await clearinghouse.isHandleAllowed(handlesA.isCreditorHandle, alice.address)).to.equal(true);
    expect(await clearinghouse.isHandleAllowed(handlesA.isCreditorHandle, bob.address)).to.equal(false);
    expect(await clearinghouse.isHandlePubliclyDecryptable(handlesA.isCreditorHandle)).to.equal(false);

    expect(await clearinghouse.isHandleAllowed(edges[0].handle, alice.address)).to.equal(true);
    expect(await clearinghouse.isHandleAllowed(edges[0].handle, outsider.address)).to.equal(false);
    expect(await clearinghouse.isHandlePubliclyDecryptable(edges[0].handle)).to.equal(false);
  });

  it("HB-13 PoC: enforces MIN/MAX settlementWindow bounds and prevents closeCycle Panic(0x11) overflow", async function () {
    const { cUsdtAddr, clearinghouse } = await deployFixture();
    const minWin = await clearinghouse.MIN_SETTLEMENT_WINDOW();
    const maxWin = await clearinghouse.MAX_SETTLEMENT_WINDOW();
    expect(minWin).to.equal(60n);
    expect(maxWin).to.equal(30n * 86_400n);

    const sub = (await time.latest()) + 3600;
    for (const invalid of [0n, 1n, minWin - 1n, maxWin + 1n, MAX_UINT64]) {
      await expect(
        clearinghouse.createCycleWithWindow([alice.address, bob.address], cUsdtAddr, sub, invalid),
      ).to.be.revertedWithCustomError(clearinghouse, "InvalidSettlementWindow");
    }

    await (
      await clearinghouse.createCycleWithWindow([alice.address, bob.address], cUsdtAddr, sub, minWin)
    ).wait();
    await (await clearinghouse.closeCycle(0)).wait();
    const d0 = await clearinghouse.getCycleDeadlines(0);
    expect(d0.settlementWindow).to.equal(minWin);

    await (
      await clearinghouse.createCycleWithWindow([alice.address, bob.address], cUsdtAddr, sub + 60, maxWin)
    ).wait();
    await (await clearinghouse.closeCycle(1)).wait();
    const d1 = await clearinghouse.getCycleDeadlines(1);
    expect(d1.settlementWindow).to.equal(maxWin);
    expect(d1.settlementDeadline).to.be.greaterThan(0n);
  });
});
