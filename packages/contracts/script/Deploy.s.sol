// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {KyroRegistry} from "../src/KyroRegistry.sol";
import {KyroFeeVault} from "../src/KyroFeeVault.sol";
import {KyroStaking} from "../src/KyroStaking.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";

interface ScriptVm {
    function envAddress(string calldata) external view returns (address);
    function envOr(string calldata, address) external view returns (address);
    function envOr(string calldata, uint256) external view returns (uint256);
    function envUint(string calldata) external view returns (uint256);
    function startBroadcast() external;
    function stopBroadcast() external;
}

/// @notice Deploys the Kyro contracts. Simulates unless forge is given --broadcast. See docs/DEPLOYMENT.md.
/// @dev KyroStaking is skipped when STAKING_TOKEN_ADDRESS is unset, because no staking token is assumed.
contract Deploy {
    ScriptVm private constant vm = ScriptVm(address(uint160(uint256(keccak256("hevm cheat code")))));
    bool public constant IS_SCRIPT = true;

    error WrongChain(uint256 expected, uint256 actual);
    error UnexpectedFeeToken(address token);

    function run() external returns (KyroRegistry registry, KyroFeeVault vault, KyroStaking staking) {
        uint256 expectedChain = vm.envOr("CHAIN_ID", uint256(4663));
        if (block.chainid != expectedChain) revert WrongChain(expectedChain, block.chainid);

        address owner = vm.envAddress("CONTRACT_OWNER");
        address usdg = vm.envAddress("USDG_ADDRESS");
        if (usdg.code.length == 0 || IERC20Metadata(usdg).decimals() != 6) revert UnexpectedFeeToken(usdg);

        address treasury = vm.envAddress("FEE_TREASURY");
        uint256 operationsBps = vm.envOr("FEE_OPERATIONS_BPS", uint256(0));
        KyroFeeVault.Route[] memory routes = new KyroFeeVault.Route[](operationsBps == 0 ? 1 : 2);
        // operationsBps above 10000 underflows here and reverts.
        routes[0] = KyroFeeVault.Route(treasury, uint16(10_000 - operationsBps));
        if (operationsBps != 0) {
            routes[1] = KyroFeeVault.Route(vm.envAddress("FEE_OPERATIONS"), uint16(operationsBps));
        }
        address stakingToken = vm.envOr("STAKING_TOKEN_ADDRESS", address(0));

        vm.startBroadcast();
        registry = new KyroRegistry(owner, vm.envAddress("ORACLE_SIGNER"));
        vault = new KyroFeeVault(owner, IERC20(usdg), routes);
        if (stakingToken != address(0)) {
            staking = new KyroStaking(
                owner,
                IERC20(stakingToken),
                [vm.envUint("TIER_1_THRESHOLD"), vm.envUint("TIER_2_THRESHOLD"), vm.envUint("TIER_3_THRESHOLD")]
            );
        }
        vm.stopBroadcast();
    }
}
