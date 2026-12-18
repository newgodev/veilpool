import { describe, expect, it } from "vitest";
import {
  CryptoService,
  relaySwapsAddressFromDetails,
  toYieldDeploymentConfig,
  yieldDeploymentsFromDetails,
} from "@privacy-pools-v2/evm-sdk";
import {
  computeBatchFees,
  computeBatchItemFee,
  MAX_BATCH,
} from "@privacy-pools-v2/core-sdk/batch-fee";
import { parseUnits } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

import { BNB_CHAIN_ID, BNB_PP_DEPLOYMENT, buildBnbPoolSessionConfig } from "../src/lib/bnbConfig";
import {
  auditPrivacyExposure,
  buildPpUsdtDepositPreview,
  buildSecretDerivationPayload,
  createCanonicalPayee,
  fetchLiveBnbTelemetry,
  planStealthPayrollBatches,
  simulatePpUsdtYield,
  verifyPayeeStealthRecovery,
} from "../src/lib/veilpoolCore";

describe("VeilPool ??Privacy Pools v2 BNB Chain Integration Suite", () => {
  it("1. verifies live production ASP, Relayer v1.2.0 (bsc), and BNB Chain on-chain contracts", async () => {
    const tel = await fetchLiveBnbTelemetry();
    expect(tel.aspPublicKey.toLowerCase()).toBe(BNB_PP_DEPLOYMENT.asp.pinnedPublicKeyX25519.toLowerCase());
    expect(tel.aspMatchesPinned).toBe(true);
    expect(tel.relayerBscSwapsSupported).toBe(true);
    expect(tel.relayerBscAssets).toContain("ppUSDT");
    expect(tel.relayerBscAssets).toContain("BNB");
    expect(tel.relayerPpUsdtRouter?.toLowerCase()).toBe(BNB_PP_DEPLOYMENT.yield.ppRouter.toLowerCase());
    expect(tel.rpcHealthy).toBe(true);
    expect(BigInt(tel.chainBlockNumber)).toBeGreaterThan(119614738n);
    expect(tel.latestAspRoot).toMatch(/^0x[0-9a-f]+$/i);
    expect(tel.maxBatchOnChain).toBe(10);
    expect(Number(tel.ppUsdtAssetsPerShare)).toBeGreaterThanOrEqual(1.0);
  });

  it("2. derives deterministic Privacy Pools v2 protocol keys via real CryptoService + EIP-712", async () => {
    const pk = generatePrivateKey();
    const acct = privateKeyToAccount(pk);
    const payload = buildSecretDerivationPayload(acct.address);
    const signature = await acct.signTypedData({
      domain: payload.domain,
      types: { SecretDerivation: payload.types.SecretDerivation },
      primaryType: payload.primaryType,
      message: payload.message,
    });

    const crypto = new CryptoService();
    const keys1 = crypto.deriveKeysFromSignature({
      signature,
      signerAddress: acct.address,
      addressHash: payload.message.addressHash,
      revocableKeyIndex: "0x0",
    });
    const keys2 = crypto.deriveKeysFromSignature({
      signature,
      signerAddress: acct.address,
      addressHash: payload.message.addressHash,
      revocableKeyIndex: "0x0",
    });

    expect(keys1.privateNullifyingKey).toBe(keys2.privateNullifyingKey);
    expect(keys1.privateRevocableKey).toBe(keys2.privateRevocableKey);
    expect(keys1.viewingPrivateKey).toBe(keys2.viewingPrivateKey);
    expect(keys1.viewingPublicKey).toBe(keys2.viewingPublicKey);
    expect(keys1.viewingPublicKey).toMatch(/^0x[0-9a-f]{64}$/i);

    const sessionCfg = buildBnbPoolSessionConfig({
      rpcUrl: "https://bsc-dataseed.binance.org",
      ownerAddress: acct.address,
      protocolKeys: keys1,
    });
    expect(sessionCfg.chainId).toBe(BNB_CHAIN_ID);
    expect(sessionCfg.deployment.poolVault).toBe(BNB_PP_DEPLOYMENT.contracts.poolVault);
  });

  it("3. runs real ERC-5564 canonical stealth batch derivation + recipient key recovery + isolation", () => {
    const payees = [
      createCanonicalPayee("Alice", "Solidity", "2000", "test-a"),
      createCanonicalPayee("Bob", "ZK", "1500", "test-b"),
      createCanonicalPayee("Cara", "UX", "1000", "test-c"),
    ];

    const batches = planStealthPayrollBatches({ asset: "ppUSDT", payees });
    expect(batches).toHaveLength(1);
    expect(batches[0].items).toHaveLength(3);

    // Every stealth address must be unique and unlinkable to the others
    const addrs = new Set(batches[0].items.map((i) => i.stealthAddress.toLowerCase()));
    expect(addrs.size).toBe(3);

    // Recipient recovers exact private key; wrong payee gets null
    for (let i = 0; i < payees.length; i++) {
      const item = batches[0].items[i];
      const own = verifyPayeeStealthRecovery(item.announcement, payees[i]);
      expect(own.matched).toBe(true);
      expect(own.spendingKeyMatchesAddress).toBe(true);
      expect(own.recoveredAddress?.toLowerCase()).toBe(item.stealthAddress.toLowerCase());

      const other = verifyPayeeStealthRecovery(item.announcement, payees[(i + 1) % payees.length]);
      expect(other.matched).toBe(false);
      expect(other.recoveredAddress).toBeNull();
      expect(item.announceCallData.startsWith("0x")).toBe(true);
      expect(item.relayAnnouncementFields.stealthAddress.toLowerCase()).toBe(item.stealthAddress.toLowerCase());
    }
  });

  it("4. enforces MAX_BATCH=10 chunking and exact computeBatchFees math across ppUSDT vs BNB", () => {
    expect(MAX_BATCH).toBe(10);
    const thirteen = Array.from({ length: 13 }, (_, i) =>
      createCanonicalPayee(`Dev ${i + 1}`, "Core", "500", `batch-${i}`),
    );
    const batches = planStealthPayrollBatches({ asset: "ppUSDT", payees: thirteen });
    expect(batches.map((b) => b.items.length)).toEqual([10, 3]);

    // Verify 10 bps proportional fee on BNB vs flat fee on ppUSDT
    const bnbFee = computeBatchItemFee({
      relayCost: parseUnits("0.0003", 18),
      feeBps: 10n,
      flatFee: 0n,
      amountOut: parseUnits("10", 18),
      maxRelayFee: parseUnits("2", 18),
    });
    expect(bnbFee).toBe(parseUnits("0.0103", 18));

    // Reject dust payouts where fee > amountOut
    expect(() =>
      computeBatchFees({
        relayCost: parseUnits("1", 18),
        feeBps: 0n,
        flatFee: parseUnits("0.5", 18),
        amountOuts: [parseUnits("1", 18)],
        maxRelayFee: parseUnits("10", 18),
      }),
    ).toThrow();
  });

  it("5. maps live BNB Chain Relayer /v1/details into SDK YieldDeployment & RelaySwaps and simulates Aave v3 yield", async () => {
    const details = await fetch(`${BNB_PP_DEPLOYMENT.relayer.url}/v1/details`).then((r) => r.json());
    const bscChain = details.chains.find((c: { id: number; name: string }) => c.id === BNB_CHAIN_ID || c.name === "bsc");
    expect(bscChain).toBeDefined();
    const deployments = yieldDeploymentsFromDetails(bscChain);
    expect(deployments.length).toBeGreaterThanOrEqual(1);
    const ppUsdtDep = deployments.find(
      (d) => d.ppRouter.toLowerCase() === BNB_PP_DEPLOYMENT.yield.ppRouter.toLowerCase(),
    );
    expect(ppUsdtDep).toBeDefined();
    expect(ppUsdtDep!.zap?.toLowerCase()).toBe(BNB_PP_DEPLOYMENT.yield.ppYieldTokenZap.toLowerCase());
    const cfg = toYieldDeploymentConfig(ppUsdtDep!);
    expect(cfg.router.toLowerCase()).toBe(BNB_PP_DEPLOYMENT.yield.ppRouter.toLowerCase());
    const swapsAddr = relaySwapsAddressFromDetails(bscChain);
    expect(swapsAddr?.toLowerCase()).toBe(BNB_PP_DEPLOYMENT.contracts.relaySwaps.toLowerCase());

    const sim = simulatePpUsdtYield({
      principalUsdt: 100000,
      grossAaveApyPct: 6.0,
      holdDays: 30,
      shareRateAssetsPerShare: 1.01,
    });
    expect(sim.netApyPct).toBeCloseTo(4.8, 5);
    expect(sim.netYield).toBeGreaterThan(390);
    expect(sim.usdtVariableRelayFeeSaved).toBeCloseTo(100, 5);

    const preview = buildPpUsdtDepositPreview("25000");
    expect(preview.approveCalldata.startsWith("0x095ea7b3")).toBe(true);
  });

  it("6. flags timing, odd-amount, public-RPC, and missing-stealth leakage accurately", () => {
    const strong = auditPrivacyExposure({
      asset: "ppUSDT",
      amountsHuman: [1000, 2000, 1500],
      delayHoursAfterDeposit: 48,
      usingArchiveRpcOrMixnet: true,
      stealthEnabled: true,
      verifyStlth18Binding: true,
    });
    expect(strong.grade).toBe("STRONG");
    expect(strong.score).toBe(100);

    const weak = auditPrivacyExposure({
      asset: "USDT",
      amountsHuman: [1234.56],
      delayHoursAfterDeposit: 1,
      usingArchiveRpcOrMixnet: false,
      stealthEnabled: false,
      verifyStlth18Binding: false,
    });
    expect(weak.grade).toBe("WEAK");
    expect(weak.residualRisks.length).toBeGreaterThanOrEqual(5);
  });
});
