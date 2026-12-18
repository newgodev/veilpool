# Security & Privacy Policy

- **Non-custodial client-side key derivation**: Protocol keys (nullifying, revocable, viewing) are derived strictly client-side from a single EIP-712 wallet signature (`Standardized Secret Derivation` v1). No private keys or viewing keys ever leave the browser.
- **No hardcoded secrets**: Demo accounts use ephemeral in-memory keys strictly for local preview; production mode signs via the user's connected EIP-1193 wallet.
- **ERC-5564 binding check (`STLTH-18`)**: Recipients MUST verify `verifyAnnouncementBindsToWithdrawal` against the on-chain withdrawal transaction hash before treating any stealth announcement as funded.
- **BNB Chain RPC privacy**: Public `bsc-dataseed.binance.org` does not support `eth_getLogs` note discovery and exposes client IP metadata; production note discovery should route through a dedicated archive provider or mixnet transport.
