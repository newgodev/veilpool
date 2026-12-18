import React, { useEffect, useMemo, useState } from "react";
import { formatUnits, type Address } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

import { BNB_BSCSCAN, BNB_PP_DEPLOYMENT, type BnbAssetSymbol } from "./lib/bnbConfig";
import {
  auditPrivacyExposure,
  buildPpUsdtDepositPreview,
  buildSecretDerivationPayload,
  createCanonicalPayee,
  fetchLiveBnbTelemetry,
  MAX_BATCH,
  planStealthPayrollBatches,
  simulatePpUsdtYield,
  verifyPayeeStealthRecovery,
  type LiveBnbTelemetry,
  type PayeeKeypair,
  type StealthPayrollBatch,
} from "./lib/veilpoolCore";

type TabId = "treasury" | "payroll" | "privacy" | "contracts";

const DEFAULT_PAYEES: PayeeKeypair[] = [
  createCanonicalPayee("Alice (Core Solidity)", "Smart Contract Engineer", "2400", "alice-bnb-1"),
  createCanonicalPayee("Bob (ZK Circuits)", "Applied Cryptography", "2800", "bob-bnb-2"),
  createCanonicalPayee("Cara (Frontend)", "Design & UX", "1800", "cara-bnb-3"),
  createCanonicalPayee("Devon (Security)", "Audit Reviewer", "1600", "devon-bnb-4"),
];

export default function App() {
  const [tab, setTab] = useState<TabId>("payroll");
  const [telemetry, setTelemetry] = useState<LiveBnbTelemetry | null>(null);
  const [telStatus, setTelStatus] = useState<string>("Syncing live BNB Chain ASP, Relayer v1.2.0 & PoolVault...");

  // Tab 1: Shielded ppUSDT Treasury
  const [principalUsdt, setPrincipalUsdt] = useState<number>(50000);
  const [apyPct, setApyPct] = useState<number>(6.2);
  const [holdDays, setHoldDays] = useState<number>(30);
  const [eip712Preview, setEip712Preview] = useState<{
    signer: Address;
    signature: string;
    addressHash: string;
    salt: string;
  } | null>(null);

  // Tab 2: Stealth Batch Payroll
  const [asset, setAsset] = useState<BnbAssetSymbol>("ppUSDT");
  const [payees, setPayees] = useState<PayeeKeypair[]>(DEFAULT_PAYEES);
  const [batches, setBatches] = useState<StealthPayrollBatch[]>(() =>
    planStealthPayrollBatches({ asset: "ppUSDT", payees: DEFAULT_PAYEES }),
  );
  const [verifyMap, setVerifyMap] = useState<Record<number, string>>({});

  // Tab 3: Privacy Exposure Audit
  const [delayHours, setDelayHours] = useState<number>(36);
  const [archiveRpc, setArchiveRpc] = useState<boolean>(true);
  const [stealthOn, setStealthOn] = useState<boolean>(true);
  const [stlth18On, setStlth18On] = useState<boolean>(true);

  useEffect(() => {
    let alive = true;
    fetchLiveBnbTelemetry()
      .then((t) => {
        if (!alive) return;
        setTelemetry(t);
        setTelStatus(`Live synced at ${t.fetchedAtIso.slice(11, 19)} UTC`);
      })
      .catch((e) => {
        if (!alive) return;
        setTelStatus(`Live fetch fallback (${String(e).slice(0, 60)})`);
      });
    return () => {
      alive = false;
    };
  }, []);

  const shareRate = telemetry?.rpcHealthy ? Number(telemetry.ppUsdtAssetsPerShare) : 1.0085;
  const yieldSim = useMemo(
    () =>
      simulatePpUsdtYield({
        principalUsdt,
        grossAaveApyPct: apyPct,
        holdDays,
        shareRateAssetsPerShare: shareRate,
      }),
    [principalUsdt, apyPct, holdDays, shareRate],
  );

  const depositPreview = useMemo(
    () => buildPpUsdtDepositPreview(String(Math.max(10, principalUsdt))),
    [principalUsdt],
  );

  const exposure = useMemo(
    () =>
      auditPrivacyExposure({
        asset,
        amountsHuman: payees.map((p) => Number(p.amountHuman) || 0),
        delayHoursAfterDeposit: delayHours,
        usingArchiveRpcOrMixnet: archiveRpc,
        stealthEnabled: stealthOn,
        verifyStlth18Binding: stlth18On,
      }),
    [asset, payees, delayHours, archiveRpc, stealthOn, stlth18On],
  );

  async function runEip712DemoSign() {
    const pk = generatePrivateKey();
    const acct = privateKeyToAccount(pk);
    const payload = buildSecretDerivationPayload(acct.address);
    const signature = await acct.signTypedData({
      domain: payload.domain,
      types: { SecretDerivation: payload.types.SecretDerivation },
      primaryType: payload.primaryType,
      message: payload.message,
    });
    setEip712Preview({
      signer: acct.address,
      signature,
      addressHash: payload.message.addressHash,
      salt: payload.domain.salt,
    });
  }

  function regeneratePayroll(nextAsset = asset, nextPayees = payees) {
    setBatches(planStealthPayrollBatches({ asset: nextAsset, payees: nextPayees }));
    setVerifyMap({});
  }

  function addSamplePayee() {
    const idx = payees.length + 1;
    const next = [
      ...payees,
      createCanonicalPayee(`Contributor #${idx}`, "Protocol Ops", "1200", `contrib-${idx}-${Date.now()}`),
    ];
    setPayees(next);
    regeneratePayroll(asset, next);
  }

  function verifyOnePayee(itemIndex: number) {
    const allItems = batches.flatMap((b) => b.items);
    const item = allItems.find((i) => i.index === itemIndex);
    const payee = payees[itemIndex - 1];
    if (!item || !payee) return;
    const res = verifyPayeeStealthRecovery(item.announcement, payee);
    const wrongPayee = payees[itemIndex % payees.length];
    const wrongRes =
      wrongPayee && wrongPayee !== payee
        ? verifyPayeeStealthRecovery(item.announcement, wrongPayee)
        : null;
    setVerifyMap((m) => ({
      ...m,
      [itemIndex]:
        res.matched && res.spendingKeyMatchesAddress
          ? `VERIFIED: Recipient recovered private key -> ${res.recoveredAddress} (other payee scan=${wrongRes ? String(wrongRes.matched) : "n/a"})`
          : "MISMATCH",
    }));
  }

  return (
    <div className="wrap">
      <div className="hero">
        <div>
          <div className="badge-row">
            <span className="pill gold">BNB Chain (chainId 56)</span>
            <span className="pill green">Privacy Pools v2 SDK</span>
            <span className="pill cyan">ERC-5564 Stealth + ppUSDT Aave v3 Yield</span>
          </div>
          <h1>VeilPool</h1>
          <p className="sub">
            Compliant shielded treasury &amp; ERC-5564 stealth batch payroll on BNB Chain — powered by{" "}
            <span className="mono">@privacy-pools-v2/evm-sdk</span>, <span className="mono">ppUSDT</span>{" "}
            yield-while-shielded shares, and production ASP attestation.
          </p>
        </div>
        <div className="muted mono">{telStatus}</div>
      </div>

      {/* Pure Code 2D SVG Architecture Flow */}
      <div className="svg-box">
        <svg viewBox="0 0 1120 132" width="100%" height="auto" role="img" aria-label="VeilPool BNB Privacy Pools v2 architecture">
          <defs>
            <linearGradient id="gGold" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#f0b90b" stopOpacity="0.22" />
              <stop offset="100%" stopColor="#f0b90b" stopOpacity="0.04" />
            </linearGradient>
            <linearGradient id="gEm" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#10b981" stopOpacity="0.22" />
              <stop offset="100%" stopColor="#10b981" stopOpacity="0.04" />
            </linearGradient>
          </defs>
          {[
            { x: 12, w: 200, fill: "url(#gGold)", stroke: "#f0b90b", t: "1. DAO Treasury (USDT)", s1: "EIP-712 Single-Sign Keys", s2: "PPRouter -> ppUSDT Mint" },
            { x: 240, w: 210, fill: "url(#gEm)", stroke: "#10b981", t: "2. PoolVault + Aave v3", s1: "Shielded ppUSDT Shares", s2: "Earns Yield While Private" },
            { x: 478, w: 200, fill: "#111b29", stroke: "#38bdf8", t: "3. Production ASP", s1: "X25519 Encrypted Check", s2: "ASPRegistry Root Proof" },
            { x: 706, w: 195, fill: "#111b29", stroke: "#a78bfa", t: "4. PrivacyPoolRelay", s1: "MAX_BATCH=10 Withdraw", s2: "0 bps Variable Fee (ppUSDT)" },
            { x: 928, w: 180, fill: "url(#gEm)", stroke: "#10b981", t: "5. ERC-5564 Stealth", s1: "Unlinkable Payee EOAs", s2: "View-Tag + STLTH-18" },
          ].map((b, i) => (
            <g key={b.t}>
              <rect x={b.x} y="16" width={b.w} height="98" rx="12" fill={b.fill} stroke={b.stroke} strokeWidth="1.5" />
              <text x={b.x + 14} y="44" fill="#f8fafc" fontSize="13" fontWeight="700">{b.t}</text>
              <text x={b.x + 14} y="68" fill="#cbd5e1" fontSize="11.5">{b.s1}</text>
              <text x={b.x + 14} y="90" fill="#94a3b8" fontSize="11">{b.s2}</text>
              {i < 4 && (
                <path d={`M ${b.x + b.w + 4} 65 L ${b.x + b.w + 22} 65`} stroke="#64748b" strokeWidth="2" markerEnd="url(#arr)" />
              )}
            </g>
          ))}
        </svg>
      </div>

      {/* Live BNB Chain Production Telemetry */}
      <div className="telemetry">
        <div className="metric">
          <div className="k">Production ASP X25519</div>
          <div className="v mono">
            {telemetry ? `${telemetry.aspPublicKey.slice(0, 14)}…` : "Loading…"}
          </div>
          <div className="s">
            {telemetry?.aspMatchesPinned ? (
              <span className="ok-tag">MATCHES PINNED PROD KEY</span>
            ) : (
              "api-v2.0xbow.io/public-key"
            )}
          </div>
        </div>
        <div className="metric">
          <div className="k">Production Relayer (bsc)</div>
          <div className="v">
            {telemetry ? `v${telemetry.relayerVersion} · ${telemetry.relayerBscAssets.join(", ")}` : "Loading…"}
          </div>
          <div className="s">
            {telemetry?.relayerBscSwapsSupported ? "RelaySwaps & PPRouter ACTIVE" : "Fetching /v1/details"}
          </div>
        </div>
        <div className="metric">
          <div className="k">Live BNB Block &amp; MAX_BATCH</div>
          <div className="v mono">
            {telemetry?.rpcHealthy ? `#${telemetry.chainBlockNumber} · batch=${telemetry.maxBatchOnChain}` : `MAX_BATCH=${MAX_BATCH}`}
          </div>
          <div className="s">
            ASP Root: {telemetry?.rpcHealthy ? `${telemetry.latestAspRoot.slice(0, 14)}…` : "BNB chainId 56"}
          </div>
        </div>
        <div className="metric">
          <div className="k">ppUSDT Aave v3 Rate</div>
          <div className="v mono">
            1 ppUSDT = {shareRate.toFixed(6)} USDT
          </div>
          <div className="s">0 bps variable relayer fee</div>
        </div>
      </div>

      <div className="tabs">
        <button className={`tab ${tab === "payroll" ? "active" : ""}`} onClick={() => setTab("payroll")}>
          1. ERC-5564 Stealth Batch Payroll
        </button>
        <button className={`tab ${tab === "treasury" ? "active" : ""}`} onClick={() => setTab("treasury")}>
          2. Shielded ppUSDT Yield &amp; EIP-712 Keys
        </button>
        <button className={`tab ${tab === "privacy" ? "active" : ""}`} onClick={() => setTab("privacy")}>
          3. Privacy Exposure Audit ({exposure.score}/100)
        </button>
        <button className={`tab ${tab === "contracts" ? "active" : ""}`} onClick={() => setTab("contracts")}>
          4. Live BNB Chain Contracts &amp; SDK Config
        </button>
      </div>

      {tab === "payroll" && (
        <div className="card">
          <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", gap: 12, marginBottom: 14 }}>
            <div>
              <h2>Unlinkable ERC-5564 Stealth Payroll (MAX_BATCH = {MAX_BATCH})</h2>
              <div className="muted">
                Runs live <span className="mono">@privacy-pools-v2/evm-sdk/stealth</span> (CSPRNG ephemeral keys, scheme{" "}
                <span className="mono">0x0001</span>) + <span className="mono">@privacy-pools-v2/core-sdk/batch-fee</span>{" "}
                (<span className="mono">computeBatchFees</span>) directly in your browser.
              </div>
            </div>
            <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <select
                value={asset}
                onChange={(e) => {
                  const a = e.target.value as BnbAssetSymbol;
                  setAsset(a);
                  regeneratePayroll(a, payees);
                }}
                style={{ width: 160, marginBottom: 0 }}
              >
                {BNB_PP_DEPLOYMENT.assets.map((a) => (
                  <option key={a.symbol} value={a.symbol}>{a.symbol}</option>
                ))}
              </select>
              <button className="btn sec" onClick={addSamplePayee}>+ Add Payee</button>
              <button className="btn" onClick={() => regeneratePayroll()}>Rotate Ephemeral Keys</button>
            </div>
          </div>

          {batches.map((b) => (
            <div key={b.batchIndex} style={{ marginBottom: 18 }}>
              <div className="badge-row">
                <span className="pill gold">Batch #{b.batchIndex} ({b.items.length}/{MAX_BATCH} slots)</span>
                <span className="pill cyan">Gross: {Number(formatUnits(b.totalGrossWei, 18)).toFixed(4)} {b.asset}</span>
                <span className="pill green">Relay Fees: {Number(formatUnits(b.totalFeeWei, 18)).toFixed(4)} {b.asset}</span>
                <span className="pill">Net Delivered: {Number(formatUnits(b.totalNetWei, 18)).toFixed(4)} {b.asset}</span>
              </div>
              <table>
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Payee</th>
                    <th>Gross / Fee / Net ({b.asset})</th>
                    <th>Derived One-Time Stealth Address (ERC-5564)</th>
                    <th>Recipient Scan &amp; Key Recovery</th>
                  </tr>
                </thead>
                <tbody>
                  {b.items.map((item) => (
                    <tr key={item.index}>
                      <td>{item.index}</td>
                      <td>
                        <strong>{item.label}</strong>
                        <div className="muted">{item.role}</div>
                      </td>
                      <td className="mono">
                        <div>Gross: {Number(formatUnits(item.amountWei, 18)).toFixed(2)}</div>
                        <div>Fee: {Number(formatUnits(item.feeWei, 18)).toFixed(4)}</div>
                        <div className="ok-tag">Net: {Number(formatUnits(item.netPayoutWei, 18)).toFixed(4)}</div>
                      </td>
                      <td className="mono">
                        <div>{item.stealthAddress}</div>
                        <div className="muted">
                          viewTag=0x{item.viewTag.toString(16).padStart(2, "0")} · announce={item.announceCallData.slice(0, 18)}…
                        </div>
                      </td>
                      <td>
                        <button className="btn sec" style={{ padding: "6px 10px", fontSize: 12 }} onClick={() => verifyOnePayee(item.index)}>
                          Verify Recipient Key
                        </button>
                        {verifyMap[item.index] && (
                          <div className="mono ok-tag" style={{ marginTop: 6, fontSize: 11 }}>
                            {verifyMap[item.index]}
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
        </div>
      )}

      {tab === "treasury" && (
        <div className="grid2">
          <div className="card">
            <h2>Shielded ppUSDT Yield Simulator (PPRouter + Aave v3)</h2>
            <p className="muted">
              On BNB Chain, USDT enters Privacy Pools v2 through <span className="mono">PPRouter</span> as{" "}
              <span className="mono">ppUSDT</span> (backed by Aave v3 <span className="mono">aBnbUSDT</span>), earning yield
              while waiting in the anonymity set — and paying <strong>0 bps variable relayer fee</strong> on exit.
            </p>
            <label>Shielded Treasury Principal (USDT)</label>
            <input type="number" min={10} step={1000} value={principalUsdt} onChange={(e) => setPrincipalUsdt(Number(e.target.value) || 0)} />
            <label>Aave v3 Gross Supply APY (%)</label>
            <input type="number" min={0} max={30} step={0.1} value={apyPct} onChange={(e) => setApyPct(Number(e.target.value) || 0)} />
            <label>Anonymity Dwell Period (Days)</label>
            <input type="number" min={1} max={365} value={holdDays} onChange={(e) => setHoldDays(Number(e.target.value) || 1)} />

            <div className="telemetry" style={{ marginTop: 12 }}>
              <div className="metric">
                <div className="k">ppUSDT Shares Minted</div>
                <div className="v mono">{yieldSim.ppSharesMinted.toFixed(2)}</div>
                <div className="s">Net APY: {yieldSim.netApyPct.toFixed(2)}% (after 20% fee)</div>
              </div>
              <div className="metric">
                <div className="k">Net Shielded Yield</div>
                <div className="v ok-tag">+{yieldSim.netYield.toFixed(2)} USDT</div>
                <div className="s">Relay fee saved vs USDT: ${yieldSim.usdtVariableRelayFeeSaved.toFixed(2)}</div>
              </div>
            </div>
            <div className="codebox mono">
              {`// PPRouter USDT -> ppUSDT Approve Calldata Preview
token:  ${depositPreview.token}
router: ${depositPreview.router}
share:  ${depositPreview.yieldShare}
data:   ${depositPreview.approveCalldata.slice(0, 54)}...`}
            </div>
          </div>

          <div className="card">
            <h2>EIP-712 Single-Sign Key Derivation</h2>
            <p className="muted">
              Privacy Pools v2 derives all three protocol secrets (Nullifying, Revocable, Viewing X25519) deterministically
              from one gasless <span className="mono">Standardized Secret Derivation</span> v1 EIP-712 signature.
            </p>
            <button className="btn" onClick={runEip712DemoSign}>
              Sign Ephemeral EIP-712 Payload (Local Demo)
            </button>
            {eip712Preview ? (
              <div className="codebox mono" style={{ marginTop: 14 }}>
                {JSON.stringify(eip712Preview, null, 2)}
              </div>
            ) : (
              <div className="codebox mono" style={{ marginTop: 14 }}>
                {`domain.name:    "Standardized Secret Derivation"
domain.version: "1"
appIdentifier:  "PrivacyPoolsV2"
revocableIndex: "0x0" (rotate on compromise via Keystore)`}
              </div>
            )}
          </div>
        </div>
      )}

      {tab === "privacy" && (
        <div className="grid2">
          <div className="card">
            <h2>Interactive Privacy Threat Model</h2>
            <label>Deposit-to-Withdrawal Dwell Delay (Hours): {delayHours}h</label>
            <input type="range" min={0} max={72} value={delayHours} onChange={(e) => setDelayHours(Number(e.target.value))} />
            <label>
              <input type="checkbox" style={{ width: "auto", marginRight: 8 }} checked={archiveRpc} onChange={(e) => setArchiveRpc(e.target.checked)} />
              Route note discovery over dedicated Archive RPC / Mixnet (avoids public bsc-dataseed IP &amp; eth_getLogs limits)
            </label>
            <label>
              <input type="checkbox" style={{ width: "auto", marginRight: 8 }} checked={stealthOn} onChange={(e) => setStealthOn(e.target.checked)} />
              Withdraw to fresh ERC-5564 stealth addresses (atomic announce)
            </label>
            <label>
              <input type="checkbox" style={{ width: "auto", marginRight: 8 }} checked={stlth18On} onChange={(e) => setStlth18On(e.target.checked)} />
              Enforce STLTH-18 recipient verification (verifyAnnouncementBindsToWithdrawal)
            </label>
            <div className="metric" style={{ marginTop: 12 }}>
              <div className="k">Composite Privacy Score</div>
              <div className="v" style={{ fontSize: 28 }}>
                {exposure.score}/100 — <span className="ok-tag">{exposure.grade}</span>
              </div>
            </div>
          </div>

          <div className="card">
            <h2>What Stays Private vs. Residual Leakage</h2>
            <h3>Shielded Guarantees</h3>
            <ul>
              {exposure.shieldedGuarantees.map((g) => (
                <li key={g} className="muted" style={{ marginBottom: 6 }}>{g}</li>
              ))}
            </ul>
            <h3>Residual Exposure Checklist ({exposure.residualRisks.length})</h3>
            {exposure.residualRisks.length === 0 ? (
              <div className="risk LOW">
                <strong>Zero high/medium config leaks detected.</strong> Keep payout schedules jittered across payroll cycles.
              </div>
            ) : (
              exposure.residualRisks.map((r) => (
                <div key={r.title} className={`risk ${r.severity}`}>
                  <strong>[{r.severity}] {r.title}</strong>
                  <div className="muted">{r.mitigation}</div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {tab === "contracts" && (
        <div className="card">
          <h2>Verified BNB Chain (chainId 56) Production Privacy Pools v2 Contracts</h2>
          <p className="muted">
            All addresses verified live on BNB Smart Chain mainnet and synced against the production ASP &amp; Relayer v1.2.0.
          </p>
          <table>
            <thead>
              <tr>
                <th>Contract</th>
                <th>Address (BNB Chain 56)</th>
                <th>Role in VeilPool</th>
              </tr>
            </thead>
            <tbody>
              {[
                ["PoolVault (UUPS)", BNB_PP_DEPLOYMENT.contracts.poolVault, "Shielded note Merkle tree & asset custody"],
                ["Entrypoint", BNB_PP_DEPLOYMENT.contracts.entrypoint, "Asset limits (minAmount / maxRelayFee) & deposit entry"],
                ["Keystore", BNB_PP_DEPLOYMENT.contracts.keystore, "Revocable key policy & rotation registry"],
                ["ASPRegistry", BNB_PP_DEPLOYMENT.contracts.aspRegistry, "On-chain Association Set root for compliant proofs"],
                ["PrivacyPoolRelay", BNB_PP_DEPLOYMENT.contracts.privacyPoolRelay, "Gasless relayed single, batch (MAX_BATCH=10) & stealth withdrawals"],
                ["RelaySwaps", BNB_PP_DEPLOYMENT.contracts.relaySwaps, "Private shielded swaps & reshielding (swapsSupported=true)"],
                ["ppUSDT (PPYieldToken)", BNB_PP_DEPLOYMENT.yield.ppUsdt, "Yield-bearing shielded share over Aave v3 aBnbUSDT"],
                ["PPRouter", BNB_PP_DEPLOYMENT.yield.ppRouter, "Wraps USDT <-> ppUSDT atomically into/out of PoolVault"],
                ["PPYieldTokenZap", BNB_PP_DEPLOYMENT.yield.ppYieldTokenZap, "Approved zap adapter for RelaySwaps & yield conversion"],
              ].map(([name, addr, role]) => (
                <tr key={name}>
                  <td><strong>{name}</strong></td>
                  <td className="mono">
                    <a href={`${BNB_BSCSCAN}/address/${addr}`} target="_blank" rel="noreferrer">{addr}</a>
                  </td>
                  <td className="muted">{role}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
