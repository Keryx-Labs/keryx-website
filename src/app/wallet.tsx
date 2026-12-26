import { useState, useEffect, useCallback, useRef } from "react";
import { createRoot } from "react-dom/client";
import { WalletProvider } from "@/context/WalletContext";
import {
  buildAndSignTx,
  addressToScriptHex,
  signEscrowDelegation,
  sompiToKrx,
  krxToSompi,
  ADDRESS_PREFIX,
  IS_TESTNET,
  type Utxo,
} from "@/lib/wallet";
import { api, type UtxoEntry } from "@/lib/api";
import { broadcastSpend, conflictingOutpoint, spendableUtxos, withoutSpent } from "@/lib/broadcast";
import { useWallet } from "@/context/WalletContext";
import { loadRecipients, saveRecipients, MAX_NAME, MAX_RECIPIENTS, type Recipient } from "@/lib/recipients";
import WalletUnlock, { REMOVE_WARNING } from "@/components/WalletUnlock";
import { transactionFeeSompi } from "@/lib/lineup";
import WalletSoftware from "@/components/WalletSoftware";
import v6 from "@/v6";

// ── Shared primitives ─────────────────────────────────────────────────────────

function Field({
  label, value, onChange, placeholder, type = "text",
}: {
  label: string; value: string; onChange: (v: string) => void; placeholder?: string; type?: string;
}) {
  return (
    <label className={v6.label}>
      {label}
      <input
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className={v6.input}
        style={{ marginTop: 7 }}
      />
    </label>
  );
}

function shortAddr(addr: string): string {
  if (addr.length <= 20) return addr;
  return addr.slice(0, 14) + "…" + addr.slice(-8);
}

function usd(value: number): string {
  if (value > 0 && value < 0.01) return "less than $0.01";
  return "$" + value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function copyToClipboard(text: string) {
  navigator.clipboard.writeText(text).catch(() => {});
}

function isAddress(text: string): boolean {
  try {
    return addressToScriptHex(text) !== "";
  } catch {
    return false;
  }
}

/** Picks a saved recipient, or saves the address just typed under a name. */
function Recipients({ list, address, onPick, onChange, disabled }: {
  list: Recipient[]; address: string; onPick: (address: string) => void; onChange: (list: Recipient[]) => void; disabled: boolean;
}) {
  const [name, setName]   = useState("");
  const [error, setError] = useState("");
  useEffect(() => { setName(""); setError(""); }, [address]);
  const saved = list.find((r) => r.address === address);
  const canSave = !saved && address !== "" && isAddress(address);

  function update(next: Recipient[]) {
    try {
      onChange(next);
    } catch {
      setError("This browser refused to save the list.");
    }
  }

  function save() {
    const label = name.trim();
    if (!label) return;
    if (list.some((r) => r.name.toLowerCase() === label.toLowerCase())) return setError("This name is already used.");
    if (list.length >= MAX_RECIPIENTS) return setError(`The list is full (${MAX_RECIPIENTS}).`);
    update([...list, { name: label, address }].sort((a, b) => a.name.localeCompare(b.name)));
  }

  return (
    <>
      {list.length > 0 && (
        <div className={v6.saved}>
          <select
            aria-label="Saved recipients"
            className={v6.select}
            value={saved?.address ?? ""}
            onChange={(e) => onPick(e.target.value)}
            disabled={disabled}
          >
            <option value="">Saved recipients…</option>
            {list.map((r) => <option key={r.address} value={r.address}>{r.name} · {shortAddr(r.address)}</option>)}
          </select>
          {saved && (
            <button
              onClick={() => { if (window.confirm(`Remove "${saved.name}" from your recipients?`)) update(list.filter((r) => r !== saved)); }}
              disabled={disabled}
              className={`${v6.btn} ${v6.small}`}
            >
              Remove
            </button>
          )}
        </div>
      )}
      {canSave && (
        <div className={v6.saved}>
          <input
            aria-label="Recipient name"
            className={v6.input}
            value={name}
            maxLength={MAX_NAME}
            onChange={(e) => { setName(e.target.value); setError(""); }}
            onKeyDown={(e) => { if (e.key === "Enter") save(); }}
            placeholder="Name, to save this address"
          />
          <button onClick={save} disabled={!name.trim()} className={`${v6.btn} ${v6.small}`}>Save</button>
        </div>
      )}
      {error && <div className={`${v6.notice} ${v6.error}`}>{error}</div>}
    </>
  );
}

// How many UTXOs to consolidate per compound transaction.
// 80 inputs → compute_mass ≈ 89,600 — safely under the 100,000 limit.
const COMPOUND_BATCH_SIZE = 80;
// Number of batches submitted in parallel before the next group.
// Keep low to avoid flooding the indexer and stalling the live feed.
const COMPOUND_PARALLEL       = 10;
// How many UTXOs to fetch per round from the server.
const COMPOUND_FETCH_LIMIT    = 2000;  // 25 batches × 80
// Delay between parallel groups to let the node/indexer breathe.
const COMPOUND_GROUP_DELAY_MS = 500;
// Delay between rounds to let the mempool settle before re-fetching.
const COMPOUND_ROUND_DELAY_MS = 4_000;

/** Confirmed, and past the maturity of mined coins. */
const isMature = (u: UtxoEntry, daa: number) =>
  u.block_daa_score > 0 && !(u.is_coinbase && daa > 0 && u.block_daa_score + 1000 > daa);

/** What a consolidation is expected to take; its fee is the most a run may spend. */
interface CompoundCost { utxos: number; txs: number; rounds: number; feeSompi: number }

/** Batches of at least two UTXOs out of `count`. */
function batchSizes(count: number): number[] {
  const sizes = Array<number>(Math.floor(count / COMPOUND_BATCH_SIZE)).fill(COMPOUND_BATCH_SIZE);
  if (count % COMPOUND_BATCH_SIZE > 1) sizes.push(count % COMPOUND_BATCH_SIZE);
  return sizes;
}

/** Expected transactions, rounds and fees of a consolidation at the height `daa`. */
function compoundCost(count: number, daa: number): CompoundCost {
  let left = count, txs = 0, rounds = 0, feeSompi = 0;
  while (left > COMPOUND_BATCH_SIZE) {
    const taken = Math.min(left, COMPOUND_FETCH_LIMIT);
    const sizes = batchSizes(taken);
    txs += sizes.length;
    feeSompi += sizes.reduce((sum, n) => sum + transactionFeeSompi(daa, n, 1), 0);
    left -= sizes.reduce((sum, n) => sum + n - 1, 0);
    rounds++;
  }
  return { utxos: count, txs, rounds, feeSompi };
}

// ── Dashboard ─────────────────────────────────────────────────────────────────

function Dashboard() {
  const { wallet, wallets, checkPassword, remove, lock } = useWallet();
  const key = wallet!.key;
  const savedWallet = wallets.find((w) => w.address === key.address);

  // Balance — refreshed every 15s (single u64, negligible bandwidth)
  const [balanceSompi, setBalanceSompi]   = useState<number | null>(null);
  const [lastDaaScore, setLastDaaScore]   = useState(0);
  const [priceUsd, setPriceUsd]           = useState<number | null>(null);
  const [balLoading, setBalLoading]       = useState(true);
  const [balanceError, setBalanceError]   = useState("");
  const [addrCopied, setAddrCopied]       = useState(false);

  // Escrow delegation (H6): the miner prints a public escrow key, this wallet signs that it works
  // for this address. Nothing secret travels in either direction.
  const [escrowKey, setEscrowKey] = useState("");
  const [cert, setCert]           = useState("");
  const [certError, setCertError] = useState("");
  const [certCopied, setCertCopied] = useState(false);

  const handleAuthoriseMiner = useCallback(() => {
    setCertError("");
    setCert("");
    setCertCopied(false);
    try {
      setCert(signEscrowDelegation(escrowKey, key.privateKeyHex));
    } catch (e) {
      setCertError(e instanceof Error ? e.message : String(e));
    }
  }, [escrowKey, key.privateKeyHex]);
  const [utxoCount, setUtxoCount]         = useState<number | null>(null);

  // Send form
  const [recipient, setRecipient]   = useState("");
  const [recipients, setRecipients] = useState(() => loadRecipients(key.address));
  const [amount, setAmount]         = useState("");
  // Empty = the network minimum.
  const [fee, setFee]               = useState("");
  const [review, setReview]         = useState<{ tx: ReturnType<typeof buildAndSignTx>["tx"]; to: string; amountSompi: number; feeSompi: number } | null>(null);
  useEffect(() => setReview(null), [recipient, amount, fee]);
  // Asked again for every transfer.
  const [password, setPassword]           = useState("");
  const [passwordError, setPasswordError] = useState("");
  useEffect(() => { setPassword(""); setPasswordError(""); }, [review]);
  const [sendStatus, setSendStatus] = useState<"idle"|"loading-utxos"|"signing"|"checking"|"broadcasting"|"success"|"error">("idle");
  const [sendMsg, setSendMsg]       = useState("");
  const [lastTxId, setLastTxId]     = useState("");

  // Compound
  const [compoundStatus, setCompoundStatus] = useState<"idle"|"loading"|"running"|"done"|"error">("idle");
  const [compoundMsg, setCompoundMsg]       = useState("");
  const [compoundProgress, setCompoundProgress] = useState({ done: 0, total: 0 });
  // The cost shown before a run; accepting it caps what the run may spend.
  const [compoundCostShown, setCompoundCostShown] = useState<CompoundCost | null>(null);
  const [compoundAccepted, setCompoundAccepted]   = useState(false);
  const [estimating, setEstimating]               = useState(false);
  // Set by Stop, and when the wallet closes: the run ends after the group in flight.
  const compoundStop = useRef(false);
  const [compoundStopping, setCompoundStopping]   = useState(false);
  useEffect(() => () => { compoundStop.current = true; }, []);

  async function handleEstimate() {
    setEstimating(true);
    setCompoundMsg("");
    setCompoundAccepted(false);
    try {
      const [{ count }, info] = await Promise.all([api.utxoCount(key.address), api.info()]);
      setUtxoCount(count);
      setCompoundCostShown(compoundCost(count, info?.last_daa_score ?? lastDaaScore));
      setCompoundStatus("idle");
    } catch (e: unknown) {
      setCompoundMsg(e instanceof Error ? e.message : String(e));
      setCompoundStatus("error");
    } finally {
      setEstimating(false);
    }
  }

  // ── Balance refresh (cheap — balance endpoint only) ──────────────────────────

  const refreshBalance = useCallback(async () => {
    setBalLoading(true);
    setBalanceError("");
    try {
      const [bal, info] = await Promise.all([
        api.balance(key.address),
        api.info(),
      ]);
      setBalanceSompi(bal.balance_sompi);
      setLastDaaScore(info.last_daa_score ?? 0);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      setBalanceError(msg.includes("utxoindex")
        ? "Node must be started with --utxoindex to query live balance."
        : msg
      );
    } finally {
      setBalLoading(false);
    }
  }, [key.address]);

  // UTXO count: display-only, and counting forces the server to stream the
  // address's whole UTXO set from the node. Fetched on load and after a
  // send/compound — never on the 15s balance cycle.
  const refreshUtxoCount = useCallback(async () => {
    try {
      const res = await api.utxoCount(key.address);
      setUtxoCount(res.count);
    } catch {
      setUtxoCount(null);
    }
  }, [key.address]);

  useEffect(() => {
    if (IS_TESTNET) return;
    const load = () => api.market().then((m) => setPriceUsd(m.price_usd > 0 ? m.price_usd : null)).catch(() => {});
    load();
    const id = setInterval(load, 60_000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    refreshBalance();
    refreshUtxoCount();
    const id = setInterval(refreshBalance, 15_000);
    return () => clearInterval(id);
  }, [refreshBalance, refreshUtxoCount]);

  function handleCopyAddr() {
    copyToClipboard(key.address);
    setAddrCopied(true);
    setTimeout(() => setAddrCopied(false), 2000);
  }

  // ── Send (fetches UTXOs lazily, only on submit) ───────────────────────────────

  async function handleReview() {
    setSendStatus("loading-utxos");
    setSendMsg("");
    try {
      const amountSompi = krxToSompi(amount);
      const typedFee    = fee.trim() === "" ? null : krxToSompi(fee);
      if (!(amountSompi > 0)) throw new Error("Invalid amount");
      if (typedFee !== null && !(typedFee >= 0)) throw new Error("Invalid fee");
      if (!recipient.startsWith(`${ADDRESS_PREFIX}:`)) throw new Error(`Invalid destination address (must start with ${ADDRESS_PREFIX}:)`);

      const info = await api.info();
      const daa = info?.last_daa_score ?? lastDaaScore;
      const enough = amountSompi + (typedFee ?? transactionFeeSompi(daa, 1, 2));
      const utxos = await spendableUtxos(
        key.address, COMPOUND_FETCH_LIMIT,
        (list) => list.filter((u) => isMature(u, daa)).reduce((sum, u) => sum + u.amount_sompi, 0) >= enough,
        () => setSendMsg("Waiting for the change of your last transaction…")
      );
      setSendMsg("");
      const walletUtxos: Utxo[] = utxos.map((u) => ({ ...u }));

      setSendStatus("signing");
      // The minimum follows the number of inputs, which can grow with the fee.
      let feeSompi = typedFee ?? transactionFeeSompi(daa, 1, 2);
      for (;;) {
        const { tx } = buildAndSignTx(
          walletUtxos, recipient, amountSompi, feeSompi,
          key.address, key.privateKeyHex, key.publicKeyHex, daa
        );
        const minimum = transactionFeeSompi(daa, tx.inputs.length, tx.outputs.length);
        if (feeSompi >= minimum) {
          setReview({ tx, to: recipient, amountSompi, feeSompi });
          break;
        }
        if (typedFee !== null) throw new Error(`The network asks for at least ${sompiToKrx(minimum)} KRX of fee for this transaction. Leave the fee empty to use the minimum.`);
        feeSompi = minimum;
      }
      setSendStatus("idle");
    } catch (e: unknown) {
      setSendStatus("error");
      setSendMsg(e instanceof Error ? e.message : String(e));
    }
  }

  async function handleSend() {
    if (!review || sendBusy || !password) return;
    setSendStatus("checking");
    setPasswordError("");
    if (!(await checkPassword(password))) {
      setPasswordError("Wrong password.");
      setSendStatus("idle");
      return;
    }
    setSendStatus("broadcasting");
    try {
      setLastTxId(await broadcastSpend(key.address, review.tx));
      setSendStatus("success");
      setSendMsg("Transaction sent!");
      setRecipient("");
      setAmount("");
      setReview(null);
      setTimeout(refreshBalance, 3000);
      // Second count fetch lands past the server's 30s count cache, so the
      // displayed count reflects the send once the node has processed it.
      setTimeout(refreshUtxoCount, 3000);
      setTimeout(refreshUtxoCount, 35_000);
    } catch (e: unknown) {
      setReview(null);
      setSendStatus("error");
      setSendMsg(
        conflictingOutpoint(e)
          ? "One of these coins was just used by another transaction. Nothing has been sent: review the payment again."
          : e instanceof Error ? e.message : String(e)
      );
    }
  }

  // ── Compound: consolidate UTXOs by batching sweep-to-self TXs ───────────────
  //
  // For addresses with millions of UTXOs (e.g. the R&D allocation address),
  // we cannot fetch all UTXOs at once. Instead we run multiple rounds:
  //   1. Fetch COMPOUND_FETCH_LIMIT oldest UTXOs from the server.
  //   2. Consolidate them (split into batches of COMPOUND_BATCH_SIZE, broadcast
  //      COMPOUND_PARALLEL batches in parallel).
  //   3. Wait COMPOUND_ROUND_DELAY_MS for the mempool to settle, then repeat.
  //   4. Stop when the server returns ≤ COMPOUND_BATCH_SIZE UTXOs
  //      (wallet is already consolidated enough).

  async function handleCompound() {
    if (!compoundCostShown || !compoundAccepted) return;
    const budget = compoundCostShown.feeSompi;
    let spent = 0;
    let idle = 0;
    let ended: "done" | "capped" | "stopped" = "done";
    compoundStop.current = false;
    setCompoundStopping(false);
    setCompoundStatus("loading");
    setCompoundMsg("");
    setCompoundProgress({ done: 0, total: 0 });
    try {
      const info = await api.info();
      const daaScore = info?.last_daa_score ?? lastDaaScore;

      let totalBatches = 0;
      let round = 0;
      // Track UTXOs already broadcast this session to avoid double-spending when
      // the indexer hasn't marked them spent yet (lag → same UTXO re-appears).
      const spentKeys = new Set<string>();

      while (true) {
        // Fetch a capped slice of UTXOs — server sorts oldest-first so once
        // a batch is confirmed (spent) the next call returns the following slice.
        setCompoundStatus("loading");
        setCompoundMsg(round === 0
          ? "Fetching UTXOs…"
          : `Round ${round} done. Waiting for mempool… (fetching next batch)`
        );

        if (compoundStop.current) { ended = "stopped"; break; }
        const utxos = await api.utxos(key.address, COMPOUND_FETCH_LIMIT);
        const daa = (await api.info())?.last_daa_score ?? daaScore;

        // Filter out unconfirmed, immature coinbase, and already-spent UTXOs.
        const mature = withoutSpent(key.address, utxos).filter(
          (u) => isMature(u, daa)
            && !spentKeys.has(`${u.transaction_id}:${u.index}`)
        );

        if (utxos.length < COMPOUND_FETCH_LIMIT && mature.length <= COMPOUND_BATCH_SIZE) {
          // Server has no more UTXOs to give — wallet is fully consolidated.
          break;
        }

        // Batches of at least two UTXOs that pay for themselves, within the accepted cost.
        const batches: { utxos: typeof mature; feeSompi: number }[] = [];
        let committed = spent;
        let from = 0;
        for (const size of batchSizes(mature.length)) {
          const batch = mature.slice(from, (from += size));
          const feeSompi = transactionFeeSompi(daa, size, 1);
          if (batch.reduce((sum, u) => sum + u.amount_sompi, 0) <= feeSompi) {
            batch.forEach((u) => spentKeys.add(`${u.transaction_id}:${u.index}`));
            continue;
          }
          if (committed + feeSompi > budget) { ended = "capped"; break; }
          committed += feeSompi;
          batches.push({ utxos: batch, feeSompi });
        }
        if (batches.length === 0) {
          // Spent UTXOs can stay listed for a while; give up after about a minute.
          if (ended === "capped" || ++idle > 15) break;
          await new Promise((r) => setTimeout(r, COMPOUND_ROUND_DELAY_MS));
          continue;
        }
        idle = 0;
        round++;

        setCompoundProgress({ done: 0, total: batches.length });
        setCompoundStatus("running");
        setCompoundMsg(`Round ${round}: consolidating ${mature.length.toLocaleString("en-US")} UTXOs (${batches.length} batches)…`);

        // Process batches in parallel groups of COMPOUND_PARALLEL
        for (let i = 0; i < batches.length; i += COMPOUND_PARALLEL) {
          if (compoundStop.current) { ended = "stopped"; break; }
          const group = batches.slice(i, i + COMPOUND_PARALLEL);
          await Promise.all(group.map(async ({ utxos: batch, feeSompi }) => {
            const outValue = batch.reduce((s, u) => s + u.amount_sompi, 0) - feeSompi;

            const { tx } = buildAndSignTx(
              batch.map((u) => ({ ...u })),
              key.address,
              outValue,
              feeSompi,
              key.address,
              key.privateKeyHex,
              key.publicKeyHex,
              daa
            );

            // Counted before the answer: a failed call may still have gone through.
            spent += feeSompi;
            try {
              await broadcastSpend(key.address, tx);
            } catch (e: unknown) {
              // Another transaction holds a coin of this batch: the next round picks up the others.
              if (!conflictingOutpoint(e)) throw e;
              spent -= feeSompi;
              return;
            }
            // Mark UTXOs as spent so they're excluded from subsequent rounds.
            batch.forEach((u) => spentKeys.add(`${u.transaction_id}:${u.index}`));
            totalBatches++;
            setCompoundProgress((p) => ({ ...p, done: p.done + 1 }));
          }));

          // Pause between parallel groups to let the indexer breathe.
          if (i + COMPOUND_PARALLEL < batches.length) {
            await new Promise((r) => setTimeout(r, COMPOUND_GROUP_DELAY_MS));
          }
        }

        if (ended !== "done") break;
        // Wait for the mempool to settle before the next round
        await new Promise((r) => setTimeout(r, COMPOUND_ROUND_DELAY_MS));
      }

      const msg = round === 0
        ? "Nothing to consolidate — wallet already has few UTXOs."
        : `${ended === "capped" ? "Stopped at the accepted cost" : ended === "stopped" ? "Stopped" : "Done"} — ${totalBatches} transaction${totalBatches !== 1 ? "s" : ""} across ${round} round${round !== 1 ? "s" : ""}, ${sompiToKrx(spent)} KRX in fees.`;
      setCompoundMsg(msg);
      setCompoundCostShown(null);
      setCompoundAccepted(false);
      setCompoundStatus("done");
      setTimeout(refreshBalance, 3000);
      setTimeout(refreshUtxoCount, 3000);
      setTimeout(refreshUtxoCount, 35_000);
    } catch (e: unknown) {
      const spentNote = spent > 0 ? ` Up to ${sompiToKrx(spent)} KRX of fees may already have been paid.` : "";
      setCompoundMsg((e instanceof Error ? e.message : String(e)) + spentNote);
      setCompoundCostShown(null);
      setCompoundAccepted(false);
      setCompoundStatus("error");
    }
  }

  const sendBusy = sendStatus === "loading-utxos" || sendStatus === "signing" || sendStatus === "checking" || sendStatus === "broadcasting";
  const compoundBusy = compoundStatus === "loading" || compoundStatus === "running";
  const minFeeKrx = transactionFeeSompi(lastDaaScore, 1, 2) / 1e8;

  return (
    <div className={v6.page}>
      <div className={v6.hero}>
        <div>
          <div className={v6.eyebrow}>Keryx {IS_TESTNET ? "testnet" : "mainnet"}{savedWallet && ` · ${savedWallet.name}`}</div>
          <h1>Keryx Wallet</h1>
          <div className={v6.lead}>Manage KRX, consolidate mining payouts and authorise your miners.</div>
        </div>
        <div className={v6.actions}>
          <button onClick={lock} disabled={sendBusy || compoundBusy} className={`${v6.btn} ${v6.small}`} title="Your password reopens the wallet">Lock</button>
          <button
            onClick={() => { if (savedWallet && window.confirm(REMOVE_WARNING)) remove(savedWallet.id); }}
            disabled={sendBusy || compoundBusy}
            className={`${v6.btn} ${v6.small} ${v6.danger}`}
            title="Removes this wallet from this browser"
          >
            Remove
          </button>
        </div>
      </div>

      <div className={v6.grid}>
        <div className={v6.stack}>
          {/* Balance and address */}
          <section className={v6.panel}>
            <div className={v6.head}>
              <h3>Balance</h3>
              <button onClick={refreshBalance} className={`${v6.btn} ${v6.small}`}>Refresh</button>
            </div>
            {balLoading && balanceSompi === null ? (
              <div className={v6.note}>Loading…</div>
            ) : balanceError ? (
              <div className={`${v6.notice} ${v6.error}`}>{balanceError}</div>
            ) : (
              <>
                <div className={v6.value} style={{ marginTop: 18 }}>
                  {sompiToKrx(balanceSompi ?? 0)} <small>KRX</small>
                </div>
                {priceUsd !== null && balanceSompi !== null && (
                  <div className={v6.note}>≈ {usd((balanceSompi / 1e8) * priceUsd)}</div>
                )}
                {utxoCount !== null && (
                  <div className={v6.note}>
                    {utxoCount.toLocaleString("en-US")} UTXOs
                    {utxoCount >= COMPOUND_BATCH_SIZE && " · consolidation recommended"}
                  </div>
                )}
              </>
            )}
            <span className={v6.label}>{savedWallet ? `Address of ${savedWallet.name}` : "Your KRX address"}</span>
            <div className={v6.code}>{key.address}</div>
            <div className={v6.actions} style={{ marginTop: 14 }}>
              <button onClick={handleCopyAddr} className={`${v6.btn} ${v6.small}`}>
                {addrCopied ? "Copied" : "Copy address"}
              </button>
              <button
                onClick={lock}
                disabled={sendBusy || compoundBusy}
                className={`${v6.btn} ${v6.small}`}
                title="Locks this wallet, then lets you pick another"
              >
                Switch wallet
              </button>
            </div>
            <div className={v6.note}>Derivation path: m/44&apos;/111111&apos;/0&apos;/0/0</div>
          </section>

          {/* Send */}
          <section className={v6.panel}>
            <h3>Send KRX</h3>
            <Field label="Destination address" value={recipient} onChange={setRecipient} placeholder={`${ADDRESS_PREFIX}:q...`} />
            <Recipients
              list={recipients}
              address={recipient}
              onPick={setRecipient}
              onChange={(list) => { saveRecipients(key.address, list); setRecipients(list); }}
              disabled={sendBusy}
            />
            <div className={v6.row}>
              <Field label="Amount in KRX" value={amount} onChange={setAmount} placeholder="0.001" type="number" />
              <Field label="Fee in KRX" value={fee} onChange={setFee} placeholder="minimum" type="number" />
            </div>

            {sendStatus === "success" && (
              <div className={v6.notice}>
                {sendMsg}
                {lastTxId && (
                  <div>
                    Transaction: <a href={`../detail/?tx=${lastTxId}`}>{lastTxId}</a>
                  </div>
                )}
              </div>
            )}
            {sendStatus === "loading-utxos" && sendMsg && <div className={v6.notice}>{sendMsg}</div>}
            {sendStatus === "error" && <div className={`${v6.notice} ${v6.error}`}>Error: {sendMsg}</div>}

            {review ? (
              <form style={{ display: "block", margin: 0 }} onSubmit={(e) => { e.preventDefault(); handleSend(); }}>
                <div className={v6.breakdown}>
                  <div>Amount <b>{sompiToKrx(review.amountSompi)} KRX</b></div>
                  <div>Network fee <b>{sompiToKrx(review.feeSompi)} KRX</b></div>
                  <div className={v6.total}>Total <b>{sompiToKrx(review.amountSompi + review.feeSompi)} KRX</b></div>
                </div>
                <span className={v6.label}>To {recipients.find((r) => r.address === review.to)?.name}</span>
                <div className={v6.code}>{review.to}</div>
                <Field
                  label="Wallet password"
                  type="password"
                  value={password}
                  onChange={(v) => { setPassword(v); setPasswordError(""); }}
                  placeholder="••••••••"
                />
                {passwordError && <div className={`${v6.notice} ${v6.error}`}>{passwordError}</div>}
                <div className={v6.actions}>
                  <button type="submit" disabled={sendBusy || !password} className={`${v6.btn} ${v6.primary}`}>
                    {sendStatus === "checking" ? "Checking…" : sendStatus === "broadcasting" ? "Broadcasting…" : "Confirm and send"}
                  </button>
                  <button type="button" onClick={() => setReview(null)} disabled={sendBusy} className={v6.btn}>Cancel</button>
                </div>
              </form>
            ) : (
              <button
                onClick={handleReview}
                disabled={sendBusy || !recipient || !amount}
                className={`${v6.btn} ${v6.primary} ${v6.block}`}
              >
                {sendBusy ? "Preparing…" : "Review"}
              </button>
            )}
            <div className={v6.note}>
              Leave the fee empty to pay the network minimum: from {minFeeKrx} KRX, more when many UTXOs are spent.
            </div>
          </section>
        </div>

        <div className={v6.stack}>
          {/* Consolidate UTXOs */}
          <section className={v6.panel}>
            <h3>Consolidate UTXOs</h3>
            <p>
              Combines your many small UTXOs by sending them back to yourself, {COMPOUND_BATCH_SIZE} per
              transaction. Handy for mining payouts: it fixes slow sends and oversized transactions.
            </p>

            {compoundCostShown && !compoundBusy && (
              compoundCostShown.txs === 0 ? (
                <div className={v6.notice}>Nothing to consolidate: this wallet already holds few UTXOs.</div>
              ) : (
                <>
                  <div className={v6.breakdown}>
                    <div>UTXOs to sweep <b>{compoundCostShown.utxos.toLocaleString("en-US")}</b></div>
                    <div>Transactions needed <b>{compoundCostShown.txs.toLocaleString("en-US")}</b></div>
                    <div>Rounds <b>{compoundCostShown.rounds}</b></div>
                    <div className={v6.total}>Total network fee <b>{sompiToKrx(compoundCostShown.feeSompi)} KRX</b></div>
                  </div>
                  <div className={v6.note}>
                    The run never spends more than this. Immature mining rewards are skipped, and payouts that
                    arrive meanwhile may need another run.
                  </div>
                  <label className={v6.check}>
                    <input
                      type="checkbox"
                      checked={compoundAccepted}
                      onChange={(e) => setCompoundAccepted(e.target.checked)}
                    />
                    I accept paying up to {sompiToKrx(compoundCostShown.feeSompi)} KRX in network fees.
                  </label>
                </>
              )
            )}

            {compoundStatus === "running" && (
              <div className={v6.progress}>
                <span
                  style={{
                    width: compoundProgress.total > 0
                      ? `${(compoundProgress.done / compoundProgress.total) * 100}%`
                      : "0%",
                  }}
                />
              </div>
            )}

            {compoundMsg && (
              <div className={`${v6.notice} ${compoundStatus === "error" ? v6.error : ""}`}>{compoundMsg}</div>
            )}

            <div className={v6.actions}>
              {compoundCostShown && compoundCostShown.txs > 0 ? (
                <>
                  <button
                    onClick={handleCompound}
                    disabled={compoundBusy || !compoundAccepted}
                    className={`${v6.btn} ${v6.primary}`}
                    title={compoundAccepted ? undefined : "Accept the fee to continue"}
                  >
                    {compoundStatus === "loading" && "Fetching…"}
                    {compoundStatus === "running" && `${compoundProgress.done}/${compoundProgress.total}`}
                    {!compoundBusy && "Consolidate"}
                  </button>
                  <button
                    onClick={() => {
                      if (compoundBusy) { compoundStop.current = true; setCompoundStopping(true); return; }
                      setCompoundCostShown(null);
                      setCompoundAccepted(false);
                    }}
                    disabled={compoundBusy && compoundStopping}
                    className={v6.btn}
                  >
                    {compoundBusy ? (compoundStopping ? "Stopping…" : "Stop") : "Cancel"}
                  </button>
                </>
              ) : (
                <button onClick={handleEstimate} disabled={estimating || compoundBusy} className={v6.btn}>
                  {estimating ? "Estimating…" : "Estimate what this will cost"}
                </button>
              )}
            </div>
          </section>

          {/* Authorise a miner */}
          <section className={v6.panel}>
            <h3>Authorise a miner</h3>
            <p>
              A miner must prove it works for your address. Paste the escrow key it prints at startup:
              signed once, valid as long as you keep that pair.
            </p>
            <Field label="Escrow key printed by the miner, 64 hex" value={escrowKey} onChange={setEscrowKey} placeholder="66aef947…" />
            <div className={v6.actions}>
              <button onClick={handleAuthoriseMiner} disabled={escrowKey.trim().length === 0} className={v6.btn}>
                Authorise
              </button>
            </div>

            {certError && <div className={`${v6.notice} ${v6.error}`}>{certError}</div>}

            {cert && (
              <>
                <span className={v6.label}>Add this to your miner, nothing else changes</span>
                <div className={v6.code}>--escrow-cert {cert}</div>
                <div className={v6.actions} style={{ marginTop: 14 }}>
                  <button
                    onClick={() => { copyToClipboard(`--escrow-cert ${cert}`); setCertCopied(true); }}
                    className={`${v6.btn} ${v6.small}`}
                  >
                    {certCopied ? "Copied" : "Copy"}
                  </button>
                </div>
                <div className={v6.note}>
                  Mine to {key.address.slice(0, 14)}…{key.address.slice(-6)}: the cert only verifies against it.
                </div>
              </>
            )}
          </section>
        </div>
      </div>

      <TxHistory address={key.address} />
      <WalletSoftware wide />
    </div>
  );
}

// ── TX history ─────────────────────────────────────────────────────────────────

const TX_PAGE_SIZE = 10;

function TxHistory({ address }: { address: string }) {
  const [txs, setTxs]     = useState<Array<{ tx_id: string; amount_sompi: number; daa_score: number }>>([]);
  // Block time of each transaction, in ms.
  const [times, setTimes] = useState<Record<string, number>>({});
  const [total, setTotal] = useState<number | null>(0);
  const [page, setPage]   = useState(0);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setLoading(true);
    api.address(address, TX_PAGE_SIZE, page * TX_PAGE_SIZE)
      .then((info) => { setTxs(info.transactions); setTotal(info.total_tx_count); })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [address, page]);

  useEffect(() => {
    let left = false;
    for (const { tx_id } of txs)
      api.transaction(tx_id)
        .then(({ block }) => { if (!left && block) setTimes((known) => ({ ...known, [tx_id]: block.timestamp_ms })); })
        .catch(() => {});
    return () => { left = true; };
  }, [txs]);

  // Hide on genuinely-empty wallets only — never because the count is still
  // computing (total === null on whale addresses, which still have txs to show).
  if (txs.length === 0 && !loading) return null;
  // The API serves offsets up to 1 000.
  const totalPages = total !== null && total > 0 ? Math.min(1_000 / TX_PAGE_SIZE + 1, Math.ceil(total / TX_PAGE_SIZE)) : 1;

  return (
    <section className={`${v6.panel} ${v6.wide}`}>
      <div className={v6.head}>
        <h3>Transaction history</h3>
        {total !== null && total > 0 && <span className={v6.note} style={{ margin: 0 }}>{total.toLocaleString("en-US")} txs</span>}
      </div>
      <div className={v6.list}>
        {loading ? (
          <div className={v6.note}>Loading…</div>
        ) : txs.map((t) => {
          const s = sompiToKrx(t.amount_sompi);
          const neg = s.startsWith("-");
          return (
            <div key={t.tx_id}>
              <a href={`../detail/?tx=${t.tx_id}`}>{shortAddr(t.tx_id)}</a>
              <time>{times[t.tx_id] ? new Date(times[t.tx_id]).toISOString().slice(0, 19).replace("T", " ") + " UTC" : "—"}</time>
              <span className={neg ? v6.out : v6.in}>{neg ? "−" : "+"}{neg ? s.slice(1) : s} KRX</span>
            </div>
          );
        })}
      </div>
      {totalPages > 1 && (
        <div className={v6.pager}>
          <button onClick={() => setPage((p) => Math.max(0, p - 1))} disabled={page === 0} className={`${v6.btn} ${v6.small}`}>
            Prev
          </button>
          <span>Page {page + 1} / {totalPages}</span>
          <button
            onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
            disabled={page >= totalPages - 1}
            className={`${v6.btn} ${v6.small}`}
          >
            Next
          </button>
        </div>
      )}
    </section>
  );
}

// ── Page ───────────────────────────────────────────────────────────────────────

function WalletPage() {
  const { wallet } = useWallet();

  return wallet ? <Dashboard /> : <WalletUnlock page />;
}

createRoot(document.getElementById("wallet-app")!).render(
  <WalletProvider>
    <WalletPage />
  </WalletProvider>,
);
