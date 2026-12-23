import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ADDRESS_PREFIX, buildAndSignTx, sompiToKrx, type Utxo } from "@/lib/wallet";
import {
  buildDeposit,
  buildWithdrawTx,
  signDepositAuth,
  MIN_TX_FEE_SOMPI,
  type Deposit,
} from "@/lib/deposit";
import { LINEUP_H18 } from "@/lib/lineup";
import { api } from "@/lib/api";
import { useWallet } from "@/context/WalletContext";
import { WalletProvider } from "@/context/WalletContext";
import WalletUnlock from "@/components/WalletUnlock";
import v6 from "@/v6";
import { createRoot } from "react-dom/client";

// Hosted inference service for agents. Unset while the service is not open.
const SERVICE_URL = (process.env.NEXT_PUBLIC_AGENT_SERVICE_URL ?? "").replace(/\/+$/, "");
// Hosted gateway selling requests for USDC with x402. Unset while it is not open.
const X402_URL = (process.env.NEXT_PUBLIC_X402_GATEWAY_URL ?? "").replace(/\/+$/, "");
const STORAGE_KEY = "keryx-agent-deposit-v2";
const NETWORK = ADDRESS_PREFIX === "keryx" ? "mainnet" : "testnet-10";
const SOMPI = 100_000_000;
/** The service needs one deposit output covering a request plus this much change. */
const MIN_CHANGE_SOMPI = SOMPI / 5;

/** Price of one request per tier: the protocol's minimum reward plus the network fee. */
const TIERS = LINEUP_H18.map((model) => ({
  tier: model.tier,
  title: model.title,
  priceSompi: Math.round(model.minKrx * SOMPI) + MIN_TX_FEE_SOMPI,
}));
const PRICES = new Set(TIERS.map((t) => t.priceSompi));
/** Version of the deposit script this page opens: with the service float and a capped fee. */
const DEPOSIT_SCRIPT_VERSION = 2;
/** Most one request may take from a deposit: the price of the most expensive model. */
const CAP_SOMPI = 430_000_000;
/** Price of the tier the connection example uses. */
const EXAMPLE_COST_SOMPI = TIERS.find((t) => t.tier === 2)?.priceSompi ?? CAP_SOMPI;
/** Price of the cheapest model: the smallest deposit that pays a request. */
const CHEAPEST_SOMPI = Math.min(...TIERS.map((t) => t.priceSompi));

/**
 * Parses a KRX amount typed by a person: digits, an optional dot or comma, at most 8 decimals.
 * Anything else is refused rather than guessed. Returns sompi, or null.
 */
function parseKrx(text: string): number | null {
  const match = /^(\d{1,12})(?:[.,](\d{1,8}))?$/.exec(text.trim());
  if (!match) return null;
  const sompi = Number(match[1]) * SOMPI + Number((match[2] ?? "").padEnd(8, "0"));
  return Number.isSafeInteger(sompi) && sompi > 0 ? sompi : null;
}

/** What the browser keeps about an account. Nothing here is secret. */
interface SavedAccount {
  account: string;
  userPubkey: string;
  servicePubkey: string;
  /** The service float that completes a last request; absent on deposits opened without one. */
  floatPubkey?: string | null;
  /** Version of the deposit script: 1 without a float, 2 with one. Absent on older saves. */
  scriptVersion?: number;
  capSompi: number;
  dailySompi: number;
}

interface CreatedAccount {
  account: string;
  api_key: string;
  funding_address: string;
  service_pubkey: string;
  float_pubkey?: string | null;
  script_version?: number;
  cap_sompi: number;
}

// One entry per service, network and wallet key: an account never follows the user elsewhere.
const entryKey = (userPubkey: string) => `${SERVICE_URL}|${NETWORK}|${userPubkey}`;

function readAll(): Record<string, SavedAccount> {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}");
  } catch {
    return {};
  }
}

/** The saved account of this wallet, kept only if it describes a deposit of this wallet's key. */
function loadSaved(userPubkey: string): SavedAccount | null {
  const saved = readAll()[entryKey(userPubkey)];
  if (
    !saved ||
    saved.userPubkey !== userPubkey ||
    !/^[0-9a-f]{64}$/.test(saved.servicePubkey ?? "") ||
    (saved.floatPubkey != null && !/^[0-9a-f]{64}$/.test(saved.floatPubkey)) ||
    (saved.scriptVersion ?? (saved.floatPubkey ? 2 : 1)) !== (saved.floatPubkey ? 2 : 1) ||
    !(PRICES.has(saved.capSompi) || saved.capSompi === CAP_SOMPI) ||
    !Number.isSafeInteger(saved.dailySompi)
  ) {
    return null;
  }
  return saved;
}

function writeSaved(userPubkey: string, saved: SavedAccount | null) {
  const all = readAll();
  if (saved) all[entryKey(userPubkey)] = saved;
  else delete all[entryKey(userPubkey)];
  localStorage.setItem(STORAGE_KEY, JSON.stringify(all));
}

const cx = (...names: (string | false)[]) => names.filter(Boolean).join(" ");

function Card({ title, step, children }: { title: string; step?: number; children: React.ReactNode }) {
  return (
    <section className={v6.panel}>
      {step ? (
        <div className={v6.stepTitle}>
          <i>{step}</i>
          <h3>{title}</h3>
        </div>
      ) : (
        <h3>{title}</h3>
      )}
      {children}
    </section>
  );
}

function Btn({ children, onClick, disabled = false, ghost = false }: { children: React.ReactNode; onClick: () => void; disabled?: boolean; ghost?: boolean }) {
  return (
    <button onClick={onClick} disabled={disabled} className={cx(v6.btn, !ghost && v6.primary)}>
      {children}
    </button>
  );
}

function Field({ label, value, onChange, placeholder }: { label: string; value: string; onChange: (v: string) => void; placeholder?: string }) {
  return (
    <label className={v6.label}>
      {label}
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        inputMode="decimal"
        className={v6.input}
        style={{ marginTop: 7 }}
      />
    </label>
  );
}

/** A code block with its caption and a copy button. */
function Code({ label, children }: { label: string; children: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className={v6.codeBox}>
      <div className={v6.codeHead}>
        <span>{label}</span>
        <button
          onClick={() => {
            navigator.clipboard.writeText(children).then(() => setCopied(true)).catch(() => {});
            setTimeout(() => setCopied(false), 1500);
          }}
        >
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre>{children}</pre>
    </div>
  );
}

/** What a way to pay means, one fact per line. */
function Facts({ rows }: { rows: [string, string][] }) {
  return (
    <div className={v6.breakdown}>
      {rows.map(([label, value]) => (
        <div key={label}>
          {label} <b>{value}</b>
        </div>
      ))}
    </div>
  );
}

const Status = ({ open }: { open: boolean }) => (
  <span className={cx(v6.status, open && v6.statusOpen)}>{open ? "Open" : "Not open yet"}</span>
);

interface PricedModel {
  id: string;
  name: string;
  price: string;
}

/** Pay per request in USDC: no account, no deposit, no wallet on this site. */
function X402Card() {
  const [models, setModels] = useState<PricedModel[] | null>(null);
  useEffect(() => {
    if (!X402_URL) return;
    fetch(`${X402_URL}/v1/models`)
      .then((response) => response.json())
      .then((body: { data?: { id: string; keryx?: { name?: string; price_usd?: string | null } }[] }) =>
        setModels(
          (body.data ?? [])
            .filter((m) => typeof m.keryx?.price_usd === "string")
            .map((m) => ({ id: m.id, name: m.keryx?.name ?? m.id, price: m.keryx!.price_usd as string }))
        )
      )
      .catch(() => setModels([]));
  }, []);
  return (
    <Card title="Pay per request in USDC">
      <Status open={!!X402_URL} />
      <p>
        For agents that hold USDC on Base or Solana, with the x402 protocol. The agent pays each request, and is only
        charged once its answer is ready.
      </p>
      <Facts
        rows={[
          ["Account", "none"],
          ["API key", "none"],
          ["Deposit", "none"],
          ["Charged", "once the answer is ready"],
        ]}
      />
      {X402_URL && (
        <>
          <Code label="Endpoint, OpenAI-compatible">{`${X402_URL}/v1`}</Code>
          {models && models.length > 0 && (
            <div className={v6.list}>
              {models.map((m) => (
                <div key={m.id}>
                  <span>{m.id} · {m.name}</span>
                  <span className={v6.in}>${m.price} per request</span>
                </div>
              ))}
            </div>
          )}
          <Code label="Example with the x402 fetch client, Node">{`import { wrapFetchWithPaymentFromConfig } from "@x402/fetch";
import { ExactEvmScheme } from "@x402/evm/exact/client";
import { privateKeyToAccount } from "viem/accounts";

const pay = wrapFetchWithPaymentFromConfig(fetch, {
  schemes: [{ network: "eip155:*", client: new ExactEvmScheme(privateKeyToAccount(KEY)) }],
});
const reply = await pay("${X402_URL}/v1/chat/completions", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ model: "keryx-t2", messages: [{ role: "user", content: "Hello" }] }),
});`}</Code>
        </>
      )}
    </Card>
  );
}

function DepositIntro() {
  return (
    <Card title="Pay from a KRX deposit">
      <Status open={!!SERVICE_URL} />
      <p>
        For agents that run often. The deposit stays yours: its address is computed in your browser, never taken from the
        service.
      </p>
      <Facts
        rows={[
          ["Withdraw", "any time, with your wallet alone"],
          ["The service can spend it on", "inference requests only"],
          ["Price of a request", "set in dollars, by model and by tokens"],
          ["Daily limit", "set by you"],
        ]}
      />
      {!SERVICE_URL && (
        <div className={v6.actions}>
          <a className={v6.btn} href="https://github.com/Keryx-Labs/keryx-gateway" target="_blank" rel="noopener noreferrer">
            Run it on your machine
          </a>
        </div>
      )}
    </Card>
  );
}

function Dashboard() {
  const { wallet } = useWallet();
  const key = wallet!.key;
  // The deposit is always rebuilt from the unlocked wallet's own key, never from stored data.
  const userPubkey = useMemo(() => key.publicKeyHex.slice(2).toLowerCase(), [key.publicKeyHex]);

  const [saved, setSaved] = useState<SavedAccount | null>(null);
  const [apiKey, setApiKey] = useState("");
  const [daily, setDaily] = useState("20");
  const [amount, setAmount] = useState("");
  const [confirmed, setConfirmed] = useState<{ sompi: number; outputs: number } | null>(null);
  const [pending, setPending] = useState(0);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [message, setMessage] = useState("");

  useEffect(() => setSaved(loadSaved(userPubkey)), [userPubkey]);

  const deposit: Deposit | null = useMemo(() => {
    if (!saved) return null;
    try {
      return buildDeposit(userPubkey, saved.servicePubkey, saved.capSompi, saved.floatPubkey ?? null);
    } catch {
      return null;
    }
  }, [saved, userPubkey]);

  const depositUtxos = useCallback(async (): Promise<Utxo[]> => {
    if (!deposit) return [];
    return (await api.utxos(deposit.address)).filter(
      (u) => u.script_public_key.toLowerCase() === deposit.scriptPublicKey
    );
  }, [deposit]);

  const refresh = useCallback(async () => {
    if (!deposit) return;
    try {
      const utxos = await depositUtxos();
      const done = utxos.filter((u) => u.block_daa_score > 0);
      setConfirmed({ sompi: done.reduce((sum, u) => sum + u.amount_sompi, 0), outputs: done.length });
      setPending(utxos.filter((u) => u.block_daa_score <= 0).reduce((sum, u) => sum + u.amount_sompi, 0));
    } catch {
      setConfirmed(null);
    }
  }, [deposit, depositUtxos]);

  useEffect(() => {
    refresh();
    const timer = setInterval(refresh, 15_000);
    return () => clearInterval(timer);
  }, [refresh]);

  async function run(label: string, action: () => Promise<string>) {
    // A ref, not state: a second click in the same tick must not start a second action.
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setMessage(label);
    try {
      setMessage(await action());
    } catch (e: unknown) {
      setMessage(e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  /** Signs the terms with the wallet and asks the service for the account and a fresh API key. */
  async function requestAccount(capSompi: number, dailySompi: number): Promise<CreatedAccount> {
    const timestamp = Math.floor(Date.now() / 1000);
    const response = await fetch(`${SERVICE_URL}/v1/deposits`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        user_pubkey: userPubkey,
        max_request_sompi: capSompi,
        max_daily_sompi: dailySompi,
        timestamp,
        // Proves the request comes from the owner of this wallet.
        signature: signDepositAuth(NETWORK, userPubkey, capSompi, dailySompi, timestamp, key.privateKeyHex),
      }),
    });
    const body = await response.json().catch(() => null);
    if (!response.ok || !body) throw new Error(body?.error?.message ?? "The service refused the request.");
    const created = body as CreatedAccount;
    if (typeof created.api_key !== "string" || !/^kx_[a-z0-9-]+_[0-9a-f]{64}$/.test(created.api_key)) {
      throw new Error("The service returned an invalid API key.");
    }
    if (typeof created.service_pubkey !== "string" || !/^[0-9a-f]{64}$/.test(created.service_pubkey)) {
      throw new Error("The service returned an invalid service key.");
    }
    // This page opens version 2 deposits only: the script it rebuilds needs the service float.
    const floatPubkey = created.float_pubkey ?? null;
    if (created.script_version !== DEPOSIT_SCRIPT_VERSION || typeof floatPubkey !== "string" || !/^[0-9a-f]{64}$/.test(floatPubkey)) {
      throw new Error("The service uses a deposit script this page does not know. Nothing was saved.");
    }
    // Never trust the address the service returns: rebuild it from the keys and the cap.
    const local = buildDeposit(userPubkey, created.service_pubkey, capSompi, floatPubkey);
    if (created.cap_sompi !== capSompi || local.address !== created.funding_address) {
      throw new Error("The service returned a deposit that does not match your terms. Nothing was saved.");
    }
    return created;
  }

  const create = () =>
    run("Creating the account…", async () => {
      const capSompi = CAP_SOMPI;
      const dailySompi = parseKrx(daily);
      if (dailySompi === null) throw new Error("Enter the daily limit as a number, for example 20 or 20.5.");
      if (dailySompi < capSompi) throw new Error("The daily limit must cover at least one request.");
      const created = await requestAccount(capSompi, dailySompi);
      const next: SavedAccount = {
        account: created.account,
        userPubkey,
        servicePubkey: created.service_pubkey,
        floatPubkey: created.float_pubkey ?? null,
        scriptVersion: created.script_version,
        capSompi,
        dailySompi,
      };
      setApiKey(created.api_key);
      writeSaved(userPubkey, next);
      setSaved(next);
      return "Account created. Copy your API key now: it is shown only once.";
    });

  const renewKey = () =>
    run("Getting a new API key…", async () => {
      if (!saved || !deposit) throw new Error("No account yet.");
      const created = await requestAccount(saved.capSompi, saved.dailySompi);
      if (created.service_pubkey !== saved.servicePubkey || (created.float_pubkey ?? null) !== (saved.floatPubkey ?? null)) {
        throw new Error("The service now uses another key for this deposit. Withdraw, then open the account again.");
      }
      setApiKey(created.api_key);
      return "New API key issued. The previous one no longer works.";
    });

  const forget = () =>
    run("Forgetting the account…", async () => {
      if (confirmed === null) throw new Error("The balance could not be read. Try again.");
      if (confirmed.sompi > 0 || pending > 0) {
        throw new Error("Withdraw the deposit first: this page is your way back to it.");
      }
      if (!window.confirm("Forget this account in this browser? You can open a new one afterwards.")) return "Nothing changed.";
      writeSaved(userPubkey, null);
      setSaved(null);
      setApiKey("");
      return "Account forgotten in this browser.";
    });

  const fund = () =>
    run("Sending the deposit…", async () => {
      if (!saved || !deposit) throw new Error("No deposit yet.");
      const amountSompi = parseKrx(amount);
      if (amountSompi === null) throw new Error("Enter the amount as a number, for example 20 or 20.5.");
      // The service pays one request from one output. With a float, an output of exactly one
      // request pays it; without one, the output must also leave change behind.
      const minimum = deposit.floatPubkey ? CHEAPEST_SOMPI : saved.capSompi + MIN_CHANGE_SOMPI;
      if (amountSompi < minimum) {
        throw new Error(`Deposit at least ${sompiToKrx(minimum)} KRX: smaller deposits cannot pay a request.`);
      }
      const ok = window.confirm(
        `Send ${sompiToKrx(amountSompi)} KRX to your deposit, plus the ${sompiToKrx(MIN_TX_FEE_SOMPI)} KRX network fee?`
      );
      if (!ok) return "Nothing was sent.";
      const [utxos, info] = await Promise.all([api.utxos(key.address, 2000), api.info()]);
      const { tx } = buildAndSignTx(
        utxos.map((u) => ({ ...u })),
        deposit.address,
        amountSompi,
        MIN_TX_FEE_SOMPI,
        key.address,
        key.privateKeyHex,
        key.publicKeyHex,
        info.last_daa_score
      );
      const sent = await api.broadcast(tx);
      setAmount("");
      setTimeout(refresh, 4000);
      return `Deposit sent: ${sent.transaction_id}`;
    });

  const withdraw = () =>
    run("Withdrawing…", async () => {
      if (!deposit) throw new Error("No deposit yet.");
      const built = buildWithdrawTx(deposit, await depositUtxos(), key.address, key.privateKeyHex);
      const ok = window.confirm(
        `Withdraw ${sompiToKrx(built.amount)} KRX to your wallet? The network fee is ${sompiToKrx(MIN_TX_FEE_SOMPI)} KRX.`
      );
      if (!ok) return "Nothing was sent.";
      const sent = await api.broadcast(built.tx);
      setTimeout(refresh, 4000);
      const more = built.remaining > 0 ? ` ${built.remaining} more deposit outputs remain: withdraw again.` : "";
      return `Withdrew ${sompiToKrx(built.amount)} KRX to your wallet: ${sent.transaction_id}.${more}`;
    });

  const capTier = saved ? TIERS.filter((t) => t.priceSompi <= saved.capSompi).map((t) => t.tier) : [];

  const minimumSompi = deposit?.floatPubkey ? CHEAPEST_SOMPI : (saved?.capSompi ?? CAP_SOMPI) + MIN_CHANGE_SOMPI;

  return (
    <div className={v6.stack}>
      {!saved && (
        <Card step={1} title="Open your account">
          {SERVICE_URL ? (
            <>
              <p>
                The account pays for every model. No request can take more than {sompiToKrx(CAP_SOMPI)} KRX, the price of
                the most expensive one: that limit is written into the deposit. The daily limit is enforced by the service.
              </p>
              <Field label="Most the service may spend per day, in KRX" value={daily} onChange={setDaily} />
              <div className={v6.actions}>
                <Btn onClick={create} disabled={busy}>Create account</Btn>
              </div>
            </>
          ) : (
            <p>The hosted service is not open yet. You can already run the gateway on your own machine.</p>
          )}
        </Card>
      )}

      {saved && deposit && (
        <>
          {apiKey && (
            <Card title="Your API key, shown once">
              <p>
                Anyone holding this key can spend your deposit on inference requests, within your limits. It cannot withdraw
                funds.
              </p>
              <Code label="Keep it somewhere safe">{apiKey}</Code>
              <div className={v6.actions}>
                <Btn ghost onClick={() => setApiKey("")}>I saved it</Btn>
              </div>
            </Card>
          )}

          <div className={v6.grid}>
            <Card step={2} title="Your deposit">
              <div className={v6.value} style={{ marginTop: 20 }}>
                {confirmed === null ? "…" : sompiToKrx(confirmed.sompi)} <small>KRX</small>
              </div>
              {pending > 0 && <div className={v6.note}>+{sompiToKrx(pending)} KRX unconfirmed</div>}
              <Facts
                rows={[
                  ["Models", `up to tier ${capTier.length ? Math.max(...capTier) : "?"}`],
                  ["Most per request", `${sompiToKrx(saved.capSompi)} KRX`],
                  ["Most per day", `${sompiToKrx(saved.dailySompi)} KRX`],
                ]}
              />
              <Code label="Deposit address, verified in your browser">{deposit.address}</Code>
              <Field
                label={`Amount to deposit in KRX, at least ${sompiToKrx(minimumSompi)}`}
                value={amount}
                onChange={setAmount}
                placeholder="20"
              />
              <div className={v6.actions}>
                <Btn onClick={fund} disabled={busy}>Deposit</Btn>
                <Btn ghost onClick={withdraw} disabled={busy || !confirmed?.sompi}>Withdraw</Btn>
              </div>
              <div className={v6.note}>
                A deposit and a withdrawal each cost the network fee of {sompiToKrx(MIN_TX_FEE_SOMPI)} KRX. Each request is
                paid from a single deposit output, so one larger deposit works better than many small ones.
              </div>
            </Card>

            <Card step={3} title="Connect your agent">
              <p>
                A new request_key is a new paid request; resend the same one to retry safely. The answer comes with its Keryx
                receipt.
              </p>
              <Code label="Submit a request">
                {`curl ${SERVICE_URL}/v1/agent/requests \\
  -H "Authorization: Bearer YOUR_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"request_key": "job-1", "tier": 2,
       "max_cost_sompi": ${EXAMPLE_COST_SOMPI}, "max_tokens": 256,
       "prompt": "Summarize the risks of this liquidity pool in three points."}'`}
              </Code>
              <Code label="Read the answer, with the request_id returned above">
                {`curl ${SERVICE_URL}/v1/agent/requests/REQUEST_ID \\
  -H "Authorization: Bearer YOUR_API_KEY"`}
              </Code>
              <div className={v6.actions}>
                <Btn ghost onClick={renewKey} disabled={busy}>New API key</Btn>
                <Btn ghost onClick={forget} disabled={busy}>Forget this account</Btn>
              </div>
            </Card>
          </div>
        </>
      )}

      {message && <div className={v6.notice} role="status">{message}</div>}
    </div>
  );
}

function GatewayPage() {
  const { wallet } = useWallet();
  return (
    <div className={v6.stack}>
      <div className={cx(v6.grid, v6.even)}>
        <X402Card />
        <DepositIntro />
      </div>
      {wallet ? <Dashboard /> : <WalletUnlock />}
    </div>
  );
}

createRoot(document.getElementById("gateway-app")!).render(
  <WalletProvider>
    <GatewayPage />
  </WalletProvider>,
);
