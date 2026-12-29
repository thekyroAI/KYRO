// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Deploy} from "../script/Deploy.s.sol";
import {KyroRegistry} from "../src/KyroRegistry.sol";
import {KyroFeeVault} from "../src/KyroFeeVault.sol";
import {KyroStaking} from "../src/KyroStaking.sol";
import {MockUSDG} from "./MockUSDG.sol";
import {TestBase} from "./TestBase.sol";

interface FileVm {
    function readFile(string calldata) external view returns (string memory);
    function parseJsonAddress(string calldata, string calldata) external pure returns (address);
    function parseJsonUint(string calldata, string calldata) external pure returns (uint256);
    function projectRoot() external view returns (string memory);
}

/// @dev One test, because the script reads process-wide environment variables and forge runs tests in parallel.
contract DeployTest is TestBase {
    FileVm private constant files = FileVm(address(uint160(uint256(keccak256("hevm cheat code")))));

    function _set(string memory name, address value) private {
        vm.setEnv(name, vm.toString(value));
    }

    function test_deploysAllThreeOnRobinhoodChainAndRecordsThem() public {
        vm.chainId(4663);
        MockUSDG usdg = new MockUSDG();
        MockUSDG stakingToken = new MockUSDG();
        address owner = address(0xA11CE);
        address signer = address(0x5161);
        vm.setEnv("CHAIN_ID", "4663");
        _set("CONTRACT_OWNER", owner);
        _set("ORACLE_SIGNER", signer);
        _set("USDG_ADDRESS", address(usdg));
        _set("FEE_TREASURY", address(0x7EA5));
        vm.setEnv("FEE_OPERATIONS_BPS", "0");
        vm.setEnv("TIER_1_THRESHOLD", "100");
        vm.setEnv("TIER_2_THRESHOLD", "1000");
        vm.setEnv("TIER_3_THRESHOLD", "10000");
        vm.setEnv("DEPLOYMENTS_DIR", string.concat(files.projectRoot(), "/deployments"));

        // Without a staking token, and without saying that staking is left out, nothing is deployed.
        vm.setEnv("SKIP_STAKING", "false");
        vm.setEnv("STAKING_TOKEN_ADDRESS", "");
        Deploy script = new Deploy();
        vm.expectRevert(Deploy.NoStakingToken.selector);
        script.run();

        _set("STAKING_TOKEN_ADDRESS", address(stakingToken));
        (KyroRegistry registry, KyroFeeVault vault, KyroStaking staking) = script.run();
        assertTrue(address(staking) != address(0));
        assertTrue(registry.isSigner(signer));
        assertEq(registry.owner(), owner);
        assertEq(vault.owner(), owner);
        assertEq(address(vault.feeToken()), address(usdg));
        assertEq(address(staking.stakingToken()), address(stakingToken));
        assertEq(staking.tierThresholds()[2], 10000);

        // A test is not a broadcast, so the record goes to the file that git ignores.
        string memory json = files.readFile(string.concat(files.projectRoot(), "/deployments/4663.dry-run.json"));
        assertEq(files.parseJsonUint(json, ".chainId"), 4663);
        assertEq(files.parseJsonAddress(json, ".registry"), address(registry));
        assertEq(files.parseJsonAddress(json, ".feeVault"), address(vault));
        assertEq(files.parseJsonAddress(json, ".staking"), address(staking));
        assertEq(files.parseJsonAddress(json, ".oracleSigner"), signer);

        // Another chain is refused.
        vm.chainId(1);
        vm.expectRevert(abi.encodeWithSelector(Deploy.WrongChain.selector, 4663, 1));
        script.run();
    }
}
