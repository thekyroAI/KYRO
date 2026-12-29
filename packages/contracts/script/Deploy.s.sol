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
    function envOr(string calldata, bool) external view returns (bool);
    function envOr(string calldata, string calldata) external view returns (string memory);
    function envUint(string calldata) external view returns (uint256);
    function startBroadcast() external;
    function stopBroadcast() external;
    function isContext(uint8) external view returns (bool);
    function projectRoot() external view returns (string memory);
    function toString(uint256) external pure returns (string memory);
    function serializeAddress(string calldata, string calldata, address) external returns (string memory);
    function serializeUint(string calldata, string calldata, uint256) external returns (string memory);
    function serializeBool(string calldata, string calldata, bool) external returns (string memory);
    function writeJson(string calldata, string calldata) external;
}

/// @notice Deploys KyroRegistry, KyroFeeVault and KyroStaking, authorizes the oracle signer in the registry, and writes
///         the addresses to deployments/<chain id>.json, which the API reads. Simulates unless forge is given --broadcast,
///         and then writes deployments/<chain id>.dry-run.json instead. See packages/contracts/README.md.
/// @dev KyroStaking needs STAKING_TOKEN_ADDRESS. To leave it out on purpose, set SKIP_STAKING=true: every caller is then
///      in the public tier.
contract Deploy {
    ScriptVm private constant vm = ScriptVm(address(uint160(uint256(keccak256("hevm cheat code")))));
    bool public constant IS_SCRIPT = true;

    /// forge's ForgeContext: ScriptBroadcast and ScriptResume.
    uint8 private constant SCRIPT_BROADCAST = 6;
    uint8 private constant SCRIPT_RESUME = 7;

    error WrongChain(uint256 expected, uint256 actual);
    error UnexpectedFeeToken(address token);
    error NoStakingToken();
    error NotAContract(address token);
    error SignerNotAuthorized(address signer);

    function run() external returns (KyroRegistry registry, KyroFeeVault vault, KyroStaking staking) {
        uint256 expectedChain = vm.envOr("CHAIN_ID", uint256(4663));
        if (block.chainid != expectedChain) revert WrongChain(expectedChain, block.chainid);

        address owner = vm.envAddress("CONTRACT_OWNER");
        address signer = vm.envAddress("ORACLE_SIGNER");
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

        bool skipStaking = vm.envOr("SKIP_STAKING", false);
        address stakingToken = vm.envOr("STAKING_TOKEN_ADDRESS", address(0));
        if (!skipStaking && stakingToken == address(0)) revert NoStakingToken();
        if (!skipStaking && stakingToken.code.length == 0) revert NotAContract(stakingToken);

        vm.startBroadcast();
        // The constructor authorizes the oracle signer, so that it can commit checkpoints and its signatures verify onchain.
        registry = new KyroRegistry(owner, signer);
        vault = new KyroFeeVault(owner, IERC20(usdg), routes);
        if (!skipStaking) {
            staking = new KyroStaking(
                owner,
                IERC20(stakingToken),
                [vm.envUint("TIER_1_THRESHOLD"), vm.envUint("TIER_2_THRESHOLD"), vm.envUint("TIER_3_THRESHOLD")]
            );
        }
        vm.stopBroadcast();

        if (!registry.isSigner(signer)) revert SignerNotAuthorized(signer);
        _record(registry, vault, staking, owner, signer, usdg, stakingToken);
    }

    /// @dev Only a broadcast writes the file that the API reads. A simulation writes a separate one, which git ignores.
    function _record(
        KyroRegistry registry,
        KyroFeeVault vault,
        KyroStaking staking,
        address owner,
        address signer,
        address usdg,
        address stakingToken
    ) private {
        bool broadcast = vm.isContext(SCRIPT_BROADCAST) || vm.isContext(SCRIPT_RESUME);
        string memory key = "deployment";
        vm.serializeUint(key, "chainId", block.chainid);
        vm.serializeUint(key, "blockNumber", block.number);
        vm.serializeUint(key, "deployedAt", block.timestamp);
        vm.serializeBool(key, "broadcast", broadcast);
        vm.serializeAddress(key, "owner", owner);
        vm.serializeAddress(key, "oracleSigner", signer);
        vm.serializeAddress(key, "usdg", usdg);
        vm.serializeAddress(key, "stakingToken", stakingToken);
        vm.serializeAddress(key, "registry", address(registry));
        vm.serializeAddress(key, "feeVault", address(vault));
        string memory json = vm.serializeAddress(key, "staking", address(staking));
        string memory dir = vm.envOr("DEPLOYMENTS_DIR", string.concat(vm.projectRoot(), "/deployments"));
        string memory file = string.concat(dir, "/", vm.toString(block.chainid), broadcast ? ".json" : ".dry-run.json");
        vm.writeJson(json, file);
    }
}
