const { ethers, network } = require("hardhat");

const BSC_TESTNET_CUSDC_MOCK = "0xbD875FBC6048461f703691793049Da082CeF9e78";
const BSC_TESTNET_WRAPPERS_REGISTRY = "0x84c5B9669b1BA109D31096c64AFEF1473Ac4Db43";

async function main() {
  const [deployer] = await ethers.getSigners();
  console.info("Network:", network.name, "ChainId:", network.config.chainId);
  console.info("Deployer:", deployer.address);

  const Clearinghouse = await ethers.getContractFactory("ClearMeshClearinghouse");
  const clearinghouse = await Clearinghouse.deploy();
  await clearinghouse.waitForDeployment();
  const clearinghouseAddress = await clearinghouse.getAddress();

  console.info("ClearMeshClearinghouse deployed at:", clearinghouseAddress);
  console.info("Configured BSC Testnet cUSDCMock:", BSC_TESTNET_CUSDC_MOCK);
  console.info("Configured BSC Testnet WrappersRegistry:", BSC_TESTNET_WRAPPERS_REGISTRY);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
