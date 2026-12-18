import type { Address } from "viem";

/**
 * Official BNB Chain (chainId 56) production deployment of Privacy Pools v2
 * (0xbow / docs.privacypools.com/deployments/bnb + live Relayer v1.2.0 /v1/details).
 * Core contracts deployed deterministically on 2026-09-01 (Keystore block 119401440;
 * ASP indexes from block 119614738).
 */
export const BNB_CHAIN_ID = 56 as const;
export const BNB_PUBLIC_RPC = "https://bsc-dataseed.binance.org";
export const BNB_BSCSCAN = "https://bscscan.com";

export const BNB_PP_DEPLOYMENT = {
  chainId: BNB_CHAIN_ID,
  networkName: "BNB Smart Chain",
  relayerChainName: "bsc",
  keystoreDeployBlock: 119401440n,
  aspIndexStartBlock: 119614738n,
  contracts: {
    poolVault: "0x0Eb42804BF897662aF851370eaeAdcDBEC1b97ed" as Address,
    poolVaultImpl: "0x5f89cd5c3610c2ad870b1b33126d209fecdb69c7" as Address,
    entrypoint: "0xca1e072236D231130059eeA6Bfceb7F4e9a1F0C3" as Address,
    keystore: "0x6E463391c79b7e1A88eF26E0B023f9A6C9938a71" as Address,
    aspRegistry: "0x259C0BEa1d783c202509BD3b2688d23b8AEf58B0" as Address,
    accessRouter: "0x40a6bC296D87f71Ab31Ca3Bfb50513441fBD5160" as Address,
    privacyPoolRelay: "0x01a8Fa4dbb60187aD8d3c3d08E7Fb8C14198A461" as Address,
    relaySwaps: "0xd0395c08DD8eA7671a7A65bDca8E473e8E8260a8" as Address,
    depositVerifier: "0x49Ab3f48Ff9fa603EE81E5f28eB4214798E29862" as Address,
    ragequitVerifier: "0x687059Fc9C2488f333e06aa72CBea7E4b1D05B57" as Address,
    transact1x1Verifier: "0x1C838Ca4BB05838907E99A3e328e14d87a6859c1" as Address,
    transact5x5Verifier: "0x20D183F61B7a0A0c502d136149a827C811750272" as Address,
  },
  yield: {
    ppUsdt: "0x6C17bE9c864254CA4b2d36223f31AdE94B4d64c2" as Address,
    aBnbUsdt: "0xa9251ca9DE909CB71783723713B21E4233fbf1B1" as Address,
    ppRouter: "0x9929Ad2Edc2E0B5D59C3f5b2910812D0c8b84E16" as Address,
    ppYieldTokenZap: "0xc0FBB5D5936a6f089C1B30Ff0Fd0BEAd27b9F766" as Address,
    underlyingUsdt: "0x55d398326f99059fF775485246999027B3197955" as Address,
    ppDecimals: 18,
    underlyingDecimals: 18,
    yieldFeeBps: 2000,
  },
  assets: [
    {
      symbol: "ppUSDT",
      label: "ppUSDT (Aave v3 Shielded Yield)",
      address: "0x6C17bE9c864254CA4b2d36223f31AdE94B4d64c2" as Address,
      decimals: 18,
      minAmountHuman: 10,
      maxRelayFeeHuman: 1200,
      relayerFixedFeeUnits: 21000n,
      relayerFeeBps: 0n,
      yieldBearing: true,
      note: "Zero-bps variable relayer fee; earns Aave v3 aBnbUSDT yield while shielded inside PoolVault.",
    },
    {
      symbol: "BNB",
      label: "BNB (Native Gas Asset)",
      address: "0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE" as Address,
      decimals: 18,
      minAmountHuman: 0.02,
      maxRelayFeeHuman: 2,
      relayerFixedFeeUnits: 21000n,
      relayerFeeBps: 10n,
      yieldBearing: false,
      note: "Native BNB shielded pool (0.02 BNB min deposit, 2 BNB max relay fee cap).",
    },
    {
      symbol: "FDUSD",
      label: "FDUSD (18-dec Stablecoin)",
      address: "0xc5f0f7b66764F6ec8C8Dff7BA683102295E16409" as Address,
      decimals: 18,
      minAmountHuman: 10,
      maxRelayFeeHuman: 1200,
      relayerFixedFeeUnits: 21000n,
      relayerFeeBps: 10n,
      yieldBearing: false,
      note: "Enabled on Entrypoint & listed by production relayer v1.2.0.",
    },
    {
      symbol: "USDT",
      label: "USDT (Enters Pool as ppUSDT via PPRouter)",
      address: "0x55d398326f99059fF775485246999027B3197955" as Address,
      decimals: 18,
      minAmountHuman: 10,
      maxRelayFeeHuman: 1200,
      relayerFixedFeeUnits: 21000n,
      relayerFeeBps: 10n,
      yieldBearing: false,
      note: "Deposited through PPRouter -> minted into ppUSDT yield shares; also supported for RelaySwaps.",
    },
  ],
  asp: {
    url: "https://api-v2.0xbow.io",
    pinnedPublicKeyX25519: "0x3f651e2321b9b78c3690064b025b610942cbf755e28d44726378cf853cfd8f34" as `0x${string}`,
  },
  relayer: {
    url: "https://relayer-v2-prod-149184580131.us-east1.run.app",
    signerEoa: "0x9e2f1B234953F46c6091636290E9035618EA3C07" as Address,
    maxSwapValueWei: 440000000000000000n,
  },
  params: {
    rootHistorySize: 16,
    maxStateTreeSize: 2 ** 22,
    keystoreRootLivenessSec: 1200,
    maxKeystoreTreeSize: 2 ** 18,
  },
} as const;

export type BnbAssetSymbol = (typeof BNB_PP_DEPLOYMENT.assets)[number]["symbol"];

export function buildBnbPoolSessionConfig(params: {
  rpcUrl: string;
  ownerAddress: Address;
  protocolKeys: {
    privateNullifyingKey: `0x${string}`;
    privateRevocableKey: `0x${string}`;
    viewingPrivateKey: `0x${string}`;
    viewingPublicKey: `0x${string}`;
    revocableKeyIndex?: `0x${string}`;
  };
}) {
  return {
    chainId: BNB_CHAIN_ID,
    rpcUrl: params.rpcUrl,
    ownerAddress: params.ownerAddress,
    protocolKeys: {
      ...params.protocolKeys,
      revocableKeyIndex: params.protocolKeys.revocableKeyIndex ?? ("0x0" as `0x${string}`),
    },
    aspUrl: BNB_PP_DEPLOYMENT.asp.url,
    deployment: {
      poolVault: BNB_PP_DEPLOYMENT.contracts.poolVault,
      entrypoint: BNB_PP_DEPLOYMENT.contracts.entrypoint,
      keystore: BNB_PP_DEPLOYMENT.contracts.keystore,
      aspRegistry: BNB_PP_DEPLOYMENT.contracts.aspRegistry,
    },
    relayers: [
      {
        name: "0xBow Production Relayer (BNB Chain)",
        url: BNB_PP_DEPLOYMENT.relayer.url,
        chainId: BNB_CHAIN_ID,
        chainType: "evm" as const,
        status: "active" as const,
        address: BNB_PP_DEPLOYMENT.relayer.signerEoa,
        processorAddress: BNB_PP_DEPLOYMENT.contracts.privacyPoolRelay,
        swapProcessorAddress: BNB_PP_DEPLOYMENT.contracts.relaySwaps,
        yieldProcessorAddress: BNB_PP_DEPLOYMENT.yield.ppRouter,
      },
    ],
  };
}
