import {
  computeBatchFees,
  computeBatchItemFee,
  MAX_BATCH,
} from "@privacy-pools-v2/core-sdk/batch-fee";
import {
  buildAnnounceCall,
  deriveStealthAddress,
  deriveStealthPrivateKey,
  generateEphemeralKeyPair,
  scanAnnouncement,
  toStealthAnnouncementFields,
  SCHEME_CANONICAL,
  type Announcement,
  type CanonicalMetaAddress,
  type CompressedPubKey,
  type EvmAddress,
  type Scalar32,
} from "@privacy-pools-v2/evm-sdk/stealth";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import {
  createPublicClient,
  encodeFunctionData,
  formatUnits,
  http,
  keccak256,
  parseAbi,
  parseUnits,
  toBytes,
  toHex,
  type Address,
} from "viem";
import { bsc } from "viem/chains";
import { privateKeyToAccount } from "viem/accounts";

import { BNB_PP_DEPLOYMENT, BNB_PUBLIC_RPC, type BnbAssetSymbol } from "./bnbConfig";

/**
 * Byte-for-byte compatible EIP-712 secret derivation payload matching
 * 0xbow-io/privacy-pools-v2-monorepo/apps/sample/src/keystore/secretDerivationPayload.ts
 * (APP_IDENTIFIER = "PrivacyPoolsV2").
 */
export const PP_APP_IDENTIFIER = "PrivacyPoolsV2";
export const SECRET_DERIVATION_PURPOSE =
  "This signature is used to deterministically derive application-specific secrets from your master seed. It is not a transaction and will not cost any gas.";

export function buildSecretDerivationPayload(signerAddress: Address) {
  const addressHash = keccak256(toBytes(signerAddress));
  const salt = keccak256(toHex(PP_APP_IDENTIFIER));
  return {
    domain: {
      name: "Standardized Secret Derivation" as const,
      version: "1" as const,
      verifyingContract: "0x0000000000000000000000000000000000000000" as Address,
      salt,
    },
    message: {
      purpose: SECRET_DERIVATION_PURPOSE,
      addressHash,
    },
    primaryType: "SecretDerivation" as const,
    types: {
      EIP712Domain: [
        { name: "name", type: "string" },
        { name: "version", type: "string" },
        { name: "verifyingContract", type: "address" },
        { name: "salt", type: "bytes32" },
      ],
      SecretDerivation: [
        { name: "purpose", type: "string" },
        { name: "addressHash", type: "bytes32" },
      ],
    },
  };
}

export interface PayeeKeypair {
  label: string;
  role: string;
  spendingPrivateKey: Scalar32;
  viewingPrivateKey: Scalar32;
  metaAddress: CanonicalMetaAddress;
  metaAddressUri: string;
  amountHuman: string;
}

export interface StealthPayrollItem {
  index: number;
  label: string;
  role: string;
  amountHuman: string;
  amountWei: bigint;
  feeWei: bigint;
  netPayoutWei: bigint;
  stealthAddress: EvmAddress;
  viewTag: number;
  ephemeralPubKey: string;
  announceCallTo: string;
  announceCallData: string;
  announcement: Announcement;
  relayAnnouncementFields: ReturnType<typeof toStealthAnnouncementFields>;
}

export interface StealthPayrollBatch {
  batchIndex: number;
  asset: BnbAssetSymbol;
  items: StealthPayrollItem[];
  totalGrossWei: bigint;
  totalFeeWei: bigint;
  totalNetWei: bigint;
}

function bytesToHexLower(bytes: Uint8Array): `0x${string}` {
  return ("0x" + Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")) as `0x${string}`;
}

/**
 * Deterministically creates an ERC-5564 Canonical (scheme 0x0001) recipient
 * meta-address + keypair for demonstration/testing (spending & viewing keys separated).
 */
export function createCanonicalPayee(label: string, role: string, amountHuman: string, seedTag: string): PayeeKeypair {
  const spendBytes = toBytes(keccak256(toBytes(`veilpool:spend:${seedTag}`)));
  const viewBytes = toBytes(keccak256(toBytes(`veilpool:view:${seedTag}`)));
  const spendPub = secp256k1.getPublicKey(spendBytes, true);
  const viewPub = secp256k1.getPublicKey(viewBytes, true);

  const spendingPrivateKey = bytesToHexLower(spendBytes) as Scalar32;
  const viewingPrivateKey = bytesToHexLower(viewBytes) as Scalar32;
  const spendingPubKey = bytesToHexLower(spendPub) as CompressedPubKey;
  const viewingPubKey = bytesToHexLower(viewPub) as CompressedPubKey;

  const metaAddress: CanonicalMetaAddress = {
    scheme: SCHEME_CANONICAL,
    spendingPubKey,
    viewingPubKey,
  };
  const metaAddressUri = `st:bnb:0x${spendingPubKey.slice(2)}${viewingPubKey.slice(2)}`;
  return {
    label,
    role,
    spendingPrivateKey,
    viewingPrivateKey,
    metaAddress,
    metaAddressUri,
    amountHuman,
  };
}

/**
 * Plans and derives unlinkable ERC-5564 stealth payroll batches using:
 * - @privacy-pools-v2/core-sdk/batch-fee (`MAX_BATCH = 10`, `computeBatchFees`)
 * - @privacy-pools-v2/evm-sdk/stealth (`generateEphemeralKeyPair`, `deriveStealthAddress`, `buildAnnounceCall`, `toStealthAnnouncementFields`)
 */
export function planStealthPayrollBatches(params: {
  asset: BnbAssetSymbol;
  payees: ReadonlyArray<{
    label: string;
    role: string;
    amountHuman: string;
    metaAddress: CanonicalMetaAddress;
  }>;
  relayGasCostWei?: bigint;
}): StealthPayrollBatch[] {
  const assetCfg = BNB_PP_DEPLOYMENT.assets.find((a) => a.symbol === params.asset);
  if (!assetCfg) throw new Error(`Unsupported BNB asset: ${params.asset}`);

  // Realistic BNB Chain relay gas cost per withdrawal item (~0.00025 BNB / ~$0.15 in 18-dec token units)
  const relayCost =
    params.relayGasCostWei ??
    (params.asset === "BNB" ? parseUnits("0.0003", 18) : parseUnits("0.18", 18));
  const maxRelayFee = parseUnits(String(assetCfg.maxRelayFeeHuman), assetCfg.decimals);
  const flatFee = assetCfg.relayerFeeBps === 0n ? parseUnits("0.05", assetCfg.decimals) : 0n;

  const batches: StealthPayrollBatch[] = [];
  for (let start = 0; start < params.payees.length; start += MAX_BATCH) {
    const slice = params.payees.slice(start, start + MAX_BATCH);
    const amountOuts = slice.map((p) => parseUnits(p.amountHuman, assetCfg.decimals));

    const fees = computeBatchFees({
      relayCost,
      feeBps: assetCfg.relayerFeeBps,
      flatFee,
      amountOuts,
      maxRelayFee,
    });

    const items: StealthPayrollItem[] = slice.map((payee, idx) => {
      const eph = generateEphemeralKeyPair(SCHEME_CANONICAL);
      const derivation = deriveStealthAddress(payee.metaAddress, eph, SCHEME_CANONICAL);
      const CANONICAL_ERC5564_ANNOUNCER = "0x55649e01b5df198d18d95b5cc5051630cfd45564" as EvmAddress;
      const announceCall = buildAnnounceCall(derivation.announcement, CANONICAL_ERC5564_ANNOUNCER);
      const relayFields = toStealthAnnouncementFields(derivation);
      const amountWei = amountOuts[idx];
      const feeWei = fees[idx];
      return {
        index: start + idx + 1,
        label: payee.label,
        role: payee.role,
        amountHuman: payee.amountHuman,
        amountWei,
        feeWei,
        netPayoutWei: amountWei - feeWei,
        stealthAddress: derivation.stealthAddress,
        viewTag: derivation.announcement.viewTag,
        ephemeralPubKey: derivation.announcement.ephemeralPubKey,
        announceCallTo: announceCall.to,
        announceCallData: announceCall.data,
        announcement: derivation.announcement,
        relayAnnouncementFields: relayFields,
      };
    });

    const totalGrossWei = items.reduce((a, x) => a + x.amountWei, 0n);
    const totalFeeWei = items.reduce((a, x) => a + x.feeWei, 0n);
    batches.push({
      batchIndex: batches.length + 1,
      asset: params.asset,
      items,
      totalGrossWei,
      totalFeeWei,
      totalNetWei: totalGrossWei - totalFeeWei,
    });
  }
  return batches;
}

/**
 * Recipient-side stealth verification: scans the ERC-5564 announcement using ONLY
 * (viewingPrivateKey, spendingPubKey), then derives the one-time spending private key
 * and proves its secp256k1 EOA address matches the funded stealthAddress byte-for-byte.
 */
export function verifyPayeeStealthRecovery(
  announcement: Announcement,
  payee: PayeeKeypair,
): { matched: boolean; recoveredAddress: string | null; spendingKeyMatchesAddress: boolean } {
  const matchedAddr = scanAnnouncement(announcement, {
    scheme: SCHEME_CANONICAL,
    viewingPrivateKey: payee.viewingPrivateKey,
    spendingPublicKey: payee.metaAddress.spendingPubKey,
  });
  if (!matchedAddr) {
    return { matched: false, recoveredAddress: null, spendingKeyMatchesAddress: false };
  }
  const stealthPriv = deriveStealthPrivateKey(announcement, {
    scheme: SCHEME_CANONICAL,
    viewingPrivateKey: payee.viewingPrivateKey,
    spendingPrivateKey: payee.spendingPrivateKey,
  });
  const eoa = privateKeyToAccount(stealthPriv as `0x${string}`).address.toLowerCase();
  return {
    matched: true,
    recoveredAddress: matchedAddr,
    spendingKeyMatchesAddress: eoa === matchedAddr.toLowerCase(),
  };
}

/**
 * Simulates shielded treasury yield via Privacy Pools v2 PPRouter -> ppUSDT (Aave v3 aBnbUSDT).
 * Accounts for the on-chain 2000 bps (20%) protocol yield fee and zero-bps variable relay savings.
 */
export function simulatePpUsdtYield(params: {
  principalUsdt: number;
  grossAaveApyPct: number;
  holdDays: number;
  shareRateAssetsPerShare?: number;
}) {
  const rate = params.shareRateAssetsPerShare ?? 1.0;
  const netApyPct = params.grossAaveApyPct * (1 - BNB_PP_DEPLOYMENT.yield.yieldFeeBps / 10000);
  const grossYield = params.principalUsdt * (params.grossAaveApyPct / 100) * (params.holdDays / 365);
  const protocolFee = grossYield * (BNB_PP_DEPLOYMENT.yield.yieldFeeBps / 10000);
  const netYield = grossYield - protocolFee;
  const ppSharesMinted = params.principalUsdt / rate;
  // Compare relayer fee on withdrawing entire treasury: ppUSDT (0 bps variable) vs USDT (10 bps variable)
  const usdtVariableRelayFeeSaved = params.principalUsdt * 0.001;
  return {
    principalUsdt: params.principalUsdt,
    ppSharesMinted,
    netApyPct,
    grossYield,
    protocolFee,
    netYield,
    endingValueUsdt: params.principalUsdt + netYield,
    usdtVariableRelayFeeSaved,
  };
}

/**
 * Encodes a realistic PPRouter ERC-20 USDT -> ppUSDT approve + deposit preview for user inspection.
 */
export function buildPpUsdtDepositPreview(amountUsdtHuman: string) {
  const amountWei = parseUnits(amountUsdtHuman, 18);
  const approveData = encodeFunctionData({
    abi: parseAbi(["function approve(address spender, uint256 amount) returns (bool)"]),
    functionName: "approve",
    args: [BNB_PP_DEPLOYMENT.yield.ppRouter, amountWei],
  });
  return {
    token: BNB_PP_DEPLOYMENT.yield.underlyingUsdt,
    router: BNB_PP_DEPLOYMENT.yield.ppRouter,
    yieldShare: BNB_PP_DEPLOYMENT.yield.ppUsdt,
    zap: BNB_PP_DEPLOYMENT.yield.ppYieldTokenZap,
    amountWei: amountWei.toString(),
    approveCalldata: approveData,
  };
}

export interface PrivacyExposureReport {
  score: number;
  grade: "STRONG" | "MODERATE" | "WEAK";
  shieldedGuarantees: string[];
  residualRisks: { severity: "LOW" | "MEDIUM" | "HIGH"; title: string; mitigation: string }[];
}

export function auditPrivacyExposure(params: {
  asset: BnbAssetSymbol;
  amountsHuman: number[];
  delayHoursAfterDeposit: number;
  usingArchiveRpcOrMixnet: boolean;
  stealthEnabled: boolean;
  verifyStlth18Binding: boolean;
}): PrivacyExposureReport {
  let score = 100;
  const risks: PrivacyExposureReport["residualRisks"] = [];

  if (params.delayHoursAfterDeposit < 6) {
    score -= 22;
    risks.push({
      severity: "HIGH",
      title: "Tight deposit-to-withdrawal timing window",
      mitigation: "Hold shielded ppUSDT notes >= 24h (earning Aave v3 yield) so anonymity set grows before payroll withdrawal.",
    });
  } else if (params.delayHoursAfterDeposit < 24) {
    score -= 8;
    risks.push({
      severity: "MEDIUM",
      title: "Short dwell time (< 24h) reduces anonymity set",
      mitigation: "Pre-fund shielded treasury 24–72h ahead of payroll cycles.",
    });
  }

  const nonRound = params.amountsHuman.filter((a) => Math.abs(a - Math.round(a / 50) * 50) > 1e-6);
  if (nonRound.length > 0) {
    score -= 15;
    risks.push({
      severity: "MEDIUM",
      title: `${nonRound.length} payout(s) use unique fractional/odd amounts`,
      mitigation: "Split odd payroll totals into standardized chunks or use ppUSDT private transfers + change notes.",
    });
  }

  if (!params.usingArchiveRpcOrMixnet) {
    score -= 15;
    risks.push({
      severity: "HIGH",
      title: "Public RPC IP correlation & bsc-dataseed eth_getLogs limitation",
      mitigation: "BNB public RPC rejects eth_getLogs; route note discovery through a dedicated archive RPC over VPN/Nym mixnet.",
    });
  }

  if (!params.stealthEnabled) {
    score -= 25;
    risks.push({
      severity: "HIGH",
      title: "Direct withdrawal to known contributor EOA leaks payee identity",
      mitigation: "Enable @privacy-pools-v2/evm-sdk/stealth ERC-5564 one-time stealth addresses + atomic announce.",
    });
  }

  if (!params.verifyStlth18Binding) {
    score -= 10;
    risks.push({
      severity: "MEDIUM",
      title: "Unverified ERC-5564 announcement binding (STLTH-18)",
      mitigation: "Recipients must verify verifyAnnouncementBindsToWithdrawal(txHash) so a Byzantine relayer cannot spoof an unfunded stealth address.",
    });
  }

  if (params.asset === "USDT") {
    score -= 5;
    risks.push({
      severity: "LOW",
      title: "Plain USDT incurs 10 bps variable relayer fee",
      mitigation: "Hold shielded treasury as ppUSDT (0 bps variable relayer fee + Aave v3 yield).",
    });
  }

  score = Math.max(0, Math.min(100, score));
  const grade = score >= 80 ? "STRONG" : score >= 55 ? "MODERATE" : "WEAK";

  return {
    score,
    grade,
    shieldedGuarantees: [
      "Withdrawal ZK proof breaks on-chain link between treasury deposit commitment and recipient payout.",
      "ASP X25519 encrypted compliance attestation proves clean source-of-funds without exposing note secrets publicly.",
      "ERC-5564 stealth addresses prevent linking two monthly salaries of the same contributor on BscScan.",
      "Single-tx computeBatchFees (MAX_BATCH=10) prevents relayer cherry-picking fee concentration.",
    ],
    residualRisks: risks,
  };
}

export interface LiveBnbTelemetry {
  fetchedAtIso: string;
  aspPublicKey: string;
  aspMatchesPinned: boolean;
  relayerVersion: string;
  relayerBscSwapsSupported: boolean;
  relayerBscAssets: string[];
  relayerPpUsdtRouter: string | null;
  chainBlockNumber: string;
  latestAspRoot: string;
  maxBatchOnChain: number;
  ppUsdtAssetsPerShare: string;
  rpcHealthy: boolean;
}

const LIVE_ABI = parseAbi([
  "function latestASPRoot() view returns (uint256)",
  "function MAX_BATCH() view returns (uint256)",
  "function convertToAssets(uint256 shares) view returns (uint256)",
]);

export async function fetchLiveBnbTelemetry(rpcUrl = BNB_PUBLIC_RPC): Promise<LiveBnbTelemetry> {
  const [aspRes, relRes] = await Promise.all([
    fetch(`${BNB_PP_DEPLOYMENT.asp.url}/public-key`).then((r) => r.json() as Promise<{ publicKey: string }>),
    fetch(`${BNB_PP_DEPLOYMENT.relayer.url}/v1/details`).then(
      (r) =>
        r.json() as Promise<{
          version: string;
          chains: Array<{
            id: number;
            name: string;
            swapsSupported: boolean;
            assets: Array<{ ticker: string }>;
            yield?: Array<{ router: string; ppToken: string }>;
          }>;
        }>,
    ),
  ]);

  const bscChain = relRes.chains.find((c) => c.id === 56 || c.name === "bsc");

  let blockNum = "unavailable";
  let aspRoot = "unavailable";
  let maxBatch = MAX_BATCH;
  let shareRate = "1.000000";
  let rpcHealthy = false;

  try {
    const client = createPublicClient({ chain: bsc, transport: http(rpcUrl, { timeout: 12000 }) });
    const [bn, root, mb, assetsPerShare] = await Promise.all([
      client.getBlockNumber(),
      client.readContract({
        address: BNB_PP_DEPLOYMENT.contracts.aspRegistry,
        abi: LIVE_ABI,
        functionName: "latestASPRoot",
      }),
      client.readContract({
        address: BNB_PP_DEPLOYMENT.contracts.privacyPoolRelay,
        abi: LIVE_ABI,
        functionName: "MAX_BATCH",
      }),
      client.readContract({
        address: BNB_PP_DEPLOYMENT.yield.ppUsdt,
        abi: LIVE_ABI,
        functionName: "convertToAssets",
        args: [10n ** 18n],
      }),
    ]);
    blockNum = bn.toString();
    aspRoot = "0x" + root.toString(16);
    maxBatch = Number(mb);
    shareRate = Number(formatUnits(assetsPerShare, 18)).toFixed(6);
    rpcHealthy = true;
  } catch {
    // Keep fallback indicators if browser CORS/RPC rate-limits
  }

  return {
    fetchedAtIso: new Date().toISOString(),
    aspPublicKey: aspRes.publicKey,
    aspMatchesPinned:
      aspRes.publicKey.toLowerCase() === BNB_PP_DEPLOYMENT.asp.pinnedPublicKeyX25519.toLowerCase(),
    relayerVersion: relRes.version,
    relayerBscSwapsSupported: Boolean(bscChain?.swapsSupported),
    relayerBscAssets: (bscChain?.assets ?? []).map((a) => a.ticker),
    relayerPpUsdtRouter: bscChain?.yield?.[0]?.router ?? null,
    chainBlockNumber: blockNum,
    latestAspRoot: aspRoot,
    maxBatchOnChain: maxBatch,
    ppUsdtAssetsPerShare: shareRate,
    rpcHealthy,
  };
}

export { MAX_BATCH, computeBatchFees, computeBatchItemFee };
