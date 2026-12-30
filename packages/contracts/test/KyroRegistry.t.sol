// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {TestBase} from "./TestBase.sol";
import {KyroRegistry} from "../src/KyroRegistry.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";

contract KyroRegistryTest is TestBase {
    KyroRegistry registry;
    address owner = address(0xA11CE);
    address stranger = address(0xBAD);
    uint256 signerKey = 0x5167;
    address signer;

    function setUp() public {
        vm.warp(1_800_000_000);
        signer = vm.addr(signerKey);
        registry = new KyroRegistry(owner, signer);
    }

    function _pair(bytes32 a, bytes32 b) internal pure returns (bytes32) {
        return a < b ? keccak256(abi.encodePacked(a, b)) : keccak256(abi.encodePacked(b, a));
    }

    function _commit(bytes32 root, uint64 leaves) internal returns (uint256) {
        vm.prank(signer);
        return registry.commitCheckpoint(root, leaves, 1_700_000_000, 1_700_000_100);
    }

    function test_constructorRejectsZeroAddresses() public {
        vm.expectRevert(KyroRegistry.ZeroAddress.selector);
        new KyroRegistry(owner, address(0));
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableInvalidOwner.selector, address(0)));
        new KyroRegistry(address(0), signer);
    }

    function test_onlyOwnerManagesSigners() public {
        bytes memory denied = abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, stranger);
        vm.startPrank(stranger);
        vm.expectRevert(denied);
        registry.setSigner(stranger, true);
        vm.stopPrank();

        vm.startPrank(owner);
        registry.setSigner(stranger, true);
        assertTrue(registry.isSigner(stranger));
        registry.setSigner(signer, false);
        vm.expectRevert(KyroRegistry.ZeroAddress.selector);
        registry.setSigner(address(0), true);
        vm.stopPrank();
        assertFalse(registry.isSigner(signer));
    }

    function test_ownershipTransferIsTwoStep() public {
        vm.prank(owner);
        registry.transferOwnership(stranger);
        assertEq(registry.owner(), owner);
        vm.prank(stranger);
        registry.acceptOwnership();
        assertEq(registry.owner(), stranger);
    }

    function test_signerOrOwnerMayCommit() public {
        vm.prank(signer);
        assertEq(registry.commitCheckpoint(bytes32(uint256(1)), 1, 1, 2), 1);
        vm.prank(owner);
        assertEq(registry.commitCheckpoint(bytes32(uint256(2)), 1, 1, 2), 2);
        assertEq(registry.getCheckpoint(2).committer, owner);

        vm.expectRevert(abi.encodeWithSelector(KyroRegistry.NotSignerOrOwner.selector, stranger));
        vm.prank(stranger);
        registry.commitCheckpoint(bytes32(uint256(3)), 1, 1, 2);

        vm.prank(owner);
        registry.setSigner(signer, false);
        vm.expectRevert(abi.encodeWithSelector(KyroRegistry.NotSignerOrOwner.selector, signer));
        vm.prank(signer);
        registry.commitCheckpoint(bytes32(uint256(3)), 1, 1, 2);
    }

    function test_commitStoresCheckpoint() public {
        uint256 id = _commit(bytes32(uint256(7)), 3);
        assertEq(id, 1);
        assertEq(registry.checkpointCount(), 1);
        KyroRegistry.Checkpoint memory c = registry.getCheckpoint(1);
        assertEq(c.root, bytes32(uint256(7)));
        assertEq(c.leafCount, 3);
        assertEq(c.committedAt, block.timestamp);
        assertEq(c.committer, signer);
    }

    function test_commitRejectsInvalidInput() public {
        vm.startPrank(signer);
        vm.expectRevert(KyroRegistry.EmptyCheckpoint.selector);
        registry.commitCheckpoint(bytes32(0), 1, 1, 2);
        vm.expectRevert(KyroRegistry.EmptyCheckpoint.selector);
        registry.commitCheckpoint(bytes32(uint256(1)), 0, 1, 2);
        vm.expectRevert(abi.encodeWithSelector(KyroRegistry.InvalidPeriod.selector, 3, 2));
        registry.commitCheckpoint(bytes32(uint256(1)), 1, 3, 2);
        uint64 future = uint64(block.timestamp) + 1;
        vm.expectRevert(abi.encodeWithSelector(KyroRegistry.InvalidPeriod.selector, 1, future));
        registry.commitCheckpoint(bytes32(uint256(1)), 1, 1, future);
        registry.commitCheckpoint(bytes32(uint256(1)), 1, 1, future - 1);
        vm.expectRevert(abi.encodeWithSelector(KyroRegistry.RootAlreadyCommitted.selector, bytes32(uint256(1)), 1));
        registry.commitCheckpoint(bytes32(uint256(1)), 1, 1, 2);
        vm.stopPrank();
    }

    function test_unknownCheckpointReverts() public {
        vm.expectRevert(abi.encodeWithSelector(KyroRegistry.UnknownCheckpoint.selector, 0));
        registry.getCheckpoint(0);
        vm.expectRevert(abi.encodeWithSelector(KyroRegistry.UnknownCheckpoint.selector, 1));
        registry.verifyInclusion(1, bytes32(0), new bytes32[](0));
    }

    function test_inclusionProofs() public {
        bytes32[3] memory leaves;
        for (uint256 i; i < 3; ++i) {
            leaves[i] = registry.receiptLeaf(bytes32(i + 1), bytes32(i), signer, uint64(i), bytes32(0));
        }
        bytes32 left = _pair(leaves[0], leaves[1]);
        uint256 id = _commit(_pair(left, leaves[2]), 3);

        bytes32[] memory proof = new bytes32[](2);
        (proof[0], proof[1]) = (leaves[1], leaves[2]);
        assertTrue(registry.verifyInclusion(id, leaves[0], proof));
        assertFalse(registry.verifyInclusion(id, leaves[1], proof));

        proof = new bytes32[](1);
        proof[0] = left;
        assertTrue(registry.verifyInclusion(id, leaves[2], proof));
        bytes32 altered = registry.receiptLeaf(bytes32(uint256(3)), bytes32(uint256(2)), signer, 2, bytes32(uint256(1)));
        assertFalse(registry.verifyInclusion(id, altered, proof));
    }

    function test_verifyReceipt() public {
        KyroRegistry.Receipt memory receipt =
            KyroRegistry.Receipt(keccak256("payload"), bytes32(uint256(5)), signer, 1_700_000_050, keccak256("payment"));
        bytes32 leaf = registry.receiptLeaf(
            receipt.payloadHash, receipt.nonce, receipt.signer, receipt.issuedAt, receipt.paymentTransaction
        );
        bytes32 sibling = keccak256("sibling");
        uint256 id = _commit(_pair(leaf, sibling), 2);
        bytes32[] memory proof = new bytes32[](1);
        proof[0] = sibling;
        assertTrue(registry.verifyReceipt(id, receipt, proof));
        assertTrue(registry.verifyInclusion(id, leaf, proof));

        // Rotating the signer must not invalidate history.
        vm.prank(owner);
        registry.setSigner(signer, false);
        assertTrue(registry.verifyReceipt(id, receipt, proof));

        assertFalse(registry.verifyReceipt(id, receipt, new bytes32[](0)));
        receipt.paymentTransaction = bytes32(0);
        assertFalse(registry.verifyReceipt(id, receipt, proof));
        receipt.paymentTransaction = keccak256("payment");
        receipt.signer = stranger;
        assertFalse(registry.verifyReceipt(id, receipt, proof));
        receipt.signer = signer;
        receipt.issuedAt += 1;
        assertFalse(registry.verifyReceipt(id, receipt, proof));
        receipt.issuedAt -= 1;
        receipt.nonce = 0;
        assertFalse(registry.verifyReceipt(id, receipt, proof));
        receipt.nonce = bytes32(uint256(5));
        receipt.payloadHash = keccak256("other");
        assertFalse(registry.verifyReceipt(id, receipt, proof));
        vm.expectRevert(abi.encodeWithSelector(KyroRegistry.UnknownCheckpoint.selector, 2));
        registry.verifyReceipt(2, receipt, proof);
    }

    function testFuzz_twoLeafProof(bytes32 a, bytes32 b, bytes32 other) public {
        bytes32 leafA = registry.receiptLeaf(a, a, signer, 1, b);
        bytes32 leafB = registry.receiptLeaf(b, b, signer, 2, a);
        vm.assume(other != leafA && other != leafB);
        uint256 id = _commit(_pair(leafA, leafB), 2);
        bytes32[] memory proof = new bytes32[](1);
        proof[0] = leafB;
        assertTrue(registry.verifyInclusion(id, leafA, proof));
        assertFalse(registry.verifyInclusion(id, other, proof));
    }

    function _attestation() internal view returns (KyroRegistry.KyroAttestation memory) {
        return KyroRegistry.KyroAttestation({
            payloadHash: keccak256("data"),
            endpoint: "/v1/quote",
            nonce: bytes32(uint256(9)),
            paymentTransactionHash: keccak256("payment"),
            paymentAuthorizationNonce: keccak256("authorization"),
            issuedAt: uint64(block.timestamp),
            expiresAt: uint64(block.timestamp + 60)
        });
    }

    /// @dev Written out again here instead of calling attestationDigest, so a mistake there would be seen.
    function _signed(uint256 key, KyroRegistry.KyroAttestation memory a) internal view returns (bytes memory) {
        bytes32 domain = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId)"),
                keccak256("Kyro"),
                keccak256("1"),
                block.chainid
            )
        );
        bytes32 typeHash = keccak256(
            "KyroAttestation(bytes32 payloadHash,string endpoint,bytes32 nonce,bytes32 paymentTransactionHash,bytes32 paymentAuthorizationNonce,uint64 issuedAt,uint64 expiresAt)"
        );
        bytes32 structHash = keccak256(
            abi.encode(
                typeHash,
                a.payloadHash,
                keccak256(bytes(a.endpoint)),
                a.nonce,
                a.paymentTransactionHash,
                a.paymentAuthorizationNonce,
                a.issuedAt,
                a.expiresAt
            )
        );
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, keccak256(abi.encodePacked(hex"1901", domain, structHash)));
        return abi.encodePacked(r, s, v);
    }

    function test_verifyAttestation() public {
        KyroRegistry.KyroAttestation memory a = _attestation();
        bytes memory sig = _signed(signerKey, a);
        assertTrue(registry.verifyAttestation(a, sig));
        assertFalse(registry.verifyAttestation(a, _signed(0xDEAD, a)));
        assertFalse(registry.verifyAttestation(a, hex"1234"));
        vm.warp(block.timestamp + 60);
        assertTrue(registry.verifyAttestation(a, sig));
        vm.warp(block.timestamp + 1);
        assertFalse(registry.verifyAttestation(a, sig));
    }

    function test_everyAttestationFieldIsSigned() public view {
        bytes memory sig = _signed(signerKey, _attestation());
        for (uint256 i; i < 7; ++i) {
            KyroRegistry.KyroAttestation memory a = _attestation();
            if (i == 0) a.payloadHash = keccak256("tampered");
            if (i == 1) a.endpoint = "/v1/normalize";
            if (i == 2) a.nonce = 0;
            if (i == 3) a.paymentTransactionHash = keccak256("tampered");
            if (i == 4) a.paymentAuthorizationNonce = keccak256("tampered");
            if (i == 5) a.issuedAt -= 1;
            if (i == 6) a.expiresAt += 1;
            assertFalse(registry.verifyAttestation(a, sig));
        }
        assertTrue(registry.verifyAttestation(_attestation(), sig));
    }

    /// @dev A paid response cannot be shown as free, nor a free one as paid.
    function test_paymentFieldsAreBothSetOrBothZero() public view {
        KyroRegistry.KyroAttestation memory a = _attestation();
        a.paymentTransactionHash = 0;
        assertFalse(registry.verifyAttestation(a, _signed(signerKey, a)));
        a = _attestation();
        a.paymentAuthorizationNonce = 0;
        assertFalse(registry.verifyAttestation(a, _signed(signerKey, a)));
        a.paymentTransactionHash = 0;
        assertTrue(registry.verifyAttestation(a, _signed(signerKey, a)));
        assertFalse(registry.verifyAttestation(a, _signed(signerKey, _attestation())));
    }

    function test_expiryMustFollowIssue() public view {
        KyroRegistry.KyroAttestation memory a = _attestation();
        a.issuedAt = a.expiresAt;
        assertFalse(registry.verifyAttestation(a, _signed(signerKey, a)));
    }

    function test_rejectsMalleableTwin() public view {
        KyroRegistry.KyroAttestation memory a = _attestation();
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(signerKey, registry.attestationDigest(a));
        assertTrue(registry.verifyAttestation(a, abi.encodePacked(r, s, v)));
        bytes32 twin = bytes32(0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141 - uint256(s));
        assertFalse(registry.verifyAttestation(a, abi.encodePacked(r, twin, v == 27 ? uint8(28) : uint8(27))));
    }

    function test_revokedSignerAndOtherChainAreRejected() public {
        KyroRegistry.KyroAttestation memory a = _attestation();
        bytes memory sig = _signed(signerKey, a);
        uint256 original = block.chainid;
        vm.chainId(original + 1);
        assertFalse(registry.verifyAttestation(a, sig));
        vm.chainId(original);
        assertTrue(registry.verifyAttestation(a, sig));
        vm.prank(owner);
        registry.setSigner(signer, false);
        assertFalse(registry.verifyAttestation(a, sig));
    }

    /// @dev Vectors shared with packages/core/test/envelope.test.ts: made and signed by the TypeScript code.
    function test_attestationMatchesOffchainVectors() public {
        vm.chainId(4663);
        vm.warp(1_767_323_045);
        vm.prank(owner);
        registry.setSigner(0x19E7E376E7C213B7E7e7e46cc70A5dD086DAff2A, true);
        KyroRegistry.KyroAttestation memory a = KyroRegistry.KyroAttestation({
            payloadHash: 0xc5a8ac1ed1f170a867186ad4e24336c62942b41c209f1ef1520d607ab740f296,
            endpoint: "/v1/quote",
            nonce: 0xabababababababababababababababababababababababababababababababab,
            paymentTransactionHash: 0xcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcd,
            paymentAuthorizationNonce: 0xefefefefefefefefefefefefefefefefefefefefefefefefefefefefefefefef,
            issuedAt: 1_767_323_045,
            expiresAt: 1_767_323_345
        });
        bytes memory paid =
            hex"f4ab8911629b66911a03af45e05e76f0e1824dd9047b129ae46165879700273548362815c194ea2e55835c239bd156756f83cdfcfd1a0121972d687c996f31511b";
        bytes memory free =
            hex"8c891c839c19813c81f3e3b28a8d2270791d2239efa855dcb48bff8a40f978d9045ab58e42a4efe291cc9e6bc8a60e778af2676b7ab72612d93b6245e1e9a2221b";
        assertEq(registry.attestationDigest(a), 0x4e06e891748f1333119990b17ac99e2a1570d192cadc9df8070731cffffd0d4a);
        assertTrue(registry.verifyAttestation(a, paid));
        assertFalse(registry.verifyAttestation(a, free));
        (a.paymentTransactionHash, a.paymentAuthorizationNonce) = (0, 0);
        assertEq(registry.attestationDigest(a), 0x8214defaa1b203f12daca6482a994dd20f8ccb64d8aaf67cf81ecc0131fee45a);
        assertTrue(registry.verifyAttestation(a, free));
        assertFalse(registry.verifyAttestation(a, paid));
    }

    /// @dev Vector shared with packages/core/test/base.test.ts, so the two implementations cannot drift.
    function test_leafMatchesOffchainVector() public view {
        assertEq(
            registry.receiptLeaf(
                bytes32(uint256(0x11)),
                bytes32(uint256(0x22)),
                0x000000000000000000000000000000000000bEEF,
                1_700_000_000,
                bytes32(uint256(0x33))
            ),
            0xc01dad8db3a4f818c59719d2d90749a654ab3737f7ed138507714d34e3ff292c
        );
    }
}
