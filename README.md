# VeilPool — Compliant Shielded Treasury, `ppUSDT` Yield & ERC-5564 Stealth Payroll on BNB Chain

Built for the **BNB Chain Privacy Hackathon — Privacy Pools Track (`Private Payments, Swaps, and Yield`)**.

- **Live Web App:** https://newgodev.github.io/veilpool/
- **Repository:** https://github.com/newgodev/veilpool
- **Video Pitch (1080p):** https://github.com/newgodev/veilpool/releases/download/v1.0.0/veilpool_pitch_1080p.mp4

## 1. User Problem on BNB Chain
Web3 teams, DAOs, and merchants operating on BNB Chain face an acute transparency penalty:
1. Holding USDT treasury on a public multisig reveals total runway and cash flows to competitors.
2. Paying contributors or vendors on-chain links every salary to the treasury and exposes payees' personal wallets across months.
3. Holding idle stablecoins inside a traditional privacy pool sacrifices DeFi yield and pays proportional relayer withdrawal fees.

## 2. How VeilPool Uses Privacy Pools v2 SDK (`@privacy-pools-v2/evm-sdk` & `@privacy-pools-v2/core-sdk`)
VeilPool connects directly to the **production BNB Chain (chainId 56) Privacy Pools v2 deployment**:
- **EIP-712 Single-Sign Key Derivation**: Derives Nullifying, Revocable, and X25519 Viewing keys deterministically via `CryptoService.deriveKeysFromSignature` + canonical `Standardized Secret Derivation` v1 typed data.
- **Yield-While-Shielded Treasury (`ppUSDT`)**: Routes `USDT` through `PPRouter` (`0x9929Ad2Edc2E0B5D59C3f5b2910812D0c8b84E16`) into `ppUSDT` (`0x6C17bE9c864254CA4b2d36223f31AdE94B4d64c2`, backed by Aave v3 `aBnbUSDT`), earning yield while notes mature in the anonymity set and avoiding the 10 bps variable relayer fee charged on plain USDT/BNB.
- **Unlinkable ERC-5564 Stealth Batch Payroll (`MAX_BATCH = 10`)**: Uses `@privacy-pools-v2/evm-sdk/stealth` (`generateEphemeralKeyPair`, `deriveStealthAddress`, `buildAnnounceCall`, `toStealthAnnouncementFields`, `scanAnnouncement`, `deriveStealthPrivateKey`) and `@privacy-pools-v2/core-sdk/batch-fee` (`computeBatchFees`, `MAX_BATCH`) to batch up to 10 payees per relayed withdrawal into fresh one-time stealth addresses.
- **Live BNB Chain Production Telemetry**: Queries live ASP (`/public-key`), Production Relayer v1.2.0 (`/v1/details` for `bsc`), and on-chain `ASPRegistry.latestASPRoot()`, `PrivacyPoolRelay.MAX_BATCH()`, and `ppUSDT.convertToAssets(1e18)`.

## 3. Production BNB Chain (chainId 56) Contracts Integrated
| Contract | Address |
|---|---|
| `PoolVault` (UUPS) | `0x0Eb42804BF897662aF851370eaeAdcDBEC1b97ed` |
| `Entrypoint` | `0xca1e072236D231130059eeA6Bfceb7F4e9a1F0C3` |
| `Keystore` | `0x6E463391c79b7e1A88eF26E0B023f9A6C9938a71` |
| `ASPRegistry` | `0x259C0BEa1d783c202509BD3b2688d23b8AEf58B0` |
| `PrivacyPoolRelay` | `0x01a8Fa4dbb60187aD8d3c3d08E7Fb8C14198A461` |
| `RelaySwaps` | `0xd0395c08DD8eA7671a7A65bDca8E473e8E8260a8` |
| `ppUSDT` (`PPYieldToken`) | `0x6C17bE9c864254CA4b2d36223f31AdE94B4d64c2` |
| `PPRouter` | `0x9929Ad2Edc2E0B5D59C3f5b2910812D0c8b84E16` |
| `PPYieldTokenZap` | `0xc0FBB5D5936a6f089C1B30Ff0Fd0BEAd27b9F766` |

## 4. Privacy Design & Honest Threat Model
- **What stays private**: Link between DAO treasury deposit and contributor withdrawal (Groth16 proof over `PoolVault` state tree), contributor identity across pay cycles (fresh CSPRNG ERC-5564 stealth addresses), and private note payloads (XChaCha20-Poly1305 / X25519).
- **What can still leak & how VeilPool mitigates it**:
  1. *Timing correlation*: Incentivizes 24h+ dwell times via shielded `ppUSDT` yield so deposits never match immediate withdrawals.
  2. *Unique amount fingerprinting*: Privacy Exposure Audit warns on non-round fractional amounts and recommends chunked payouts.
  3. *BNB RPC metadata & `eth_getLogs`*: Public `bsc-dataseed.binance.org` does not serve `eth_getLogs` note discovery; VeilPool flags public RPC usage and recommends dedicated archive RPCs over VPN/mixnet.
  4. *Byzantine relayer announcement spoofing (`STLTH-18`)*: Enforces recipient-side `verifyAnnouncementBindsToWithdrawal` binding checks.

## 5. Local Setup & Verification
```bash
node scripts/setup-sdk.mjs
pnpm install --no-frozen-lockfile
pnpm test          # Runs live BNB Chain ASP/Relayer/RPC + real SDK crypto & stealth tests
pnpm run build     # Typechecks and builds static web app
```
