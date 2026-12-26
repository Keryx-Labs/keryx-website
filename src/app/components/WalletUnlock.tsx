"use client";

/**
 * WalletUnlock — reusable inline card that gates any page requiring a wallet.
 *
 * Behaviour:
 *  - No saved wallet → HomeScreen (Create / Import choice)
 *  - Create flow → mnemonic display + confirmation + password setup
 *  - Import flow → mnemonic input + password setup
 *  - Saved wallets but none open → pick one, password-only unlock
 *  - Wallet already unlocked → renders nothing
 */

import { createContext, useContext, useState } from "react";
import { createMnemonic, isValidMnemonic, deriveKey, IS_TESTNET } from "@/lib/wallet";
import WalletSoftware from "@/components/WalletSoftware";
import v6 from "@/v6";
import { useWallet } from "@/context/WalletContext";
import { MAX_WALLET_NAME } from "@/lib/session";

// ── Shared primitives ─────────────────────────────────────────────────────────

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <span className={v6.label}>{label}</span>
      {children}
    </div>
  );
}

function StyledInput({
  type = "text",
  value,
  onChange,
  placeholder,
  rows,
}: {
  type?: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  rows?: number;
}) {
  if (rows) {
    return (
      <textarea
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        rows={rows}
        className={v6.input}
        style={{ resize: "none" }}
      />
    );
  }
  return (
    <input
      type={type}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      className={v6.input}
    />
  );
}

function Btn({
  children,
  onClick,
  disabled,
  ghost,
}: {
  children: React.ReactNode;
  onClick: () => void;
  disabled?: boolean;
  ghost?: boolean;
}) {
  return (
    <button onClick={onClick} disabled={disabled} className={`${v6.btn} ${ghost ? "" : v6.primary} ${v6.block}`}>
      {children}
    </button>
  );
}

/** Whether the screens own the page (wallet route) or sit inside another page. */
const FullPage = createContext(false);

/** Frame of the wallet screens: a page hero on the wallet route, a titled column elsewhere. */
function Screen({ title, lead, onBack, children }: { title: string; lead: string; onBack?: () => void; children: React.ReactNode }) {
  const fullPage = useContext(FullPage);
  const back = onBack && <button onClick={onBack} className={`${v6.btn} ${v6.small}`}>Back</button>;
  if (!fullPage) {
    return (
      <div className={v6.stack} style={{ maxWidth: 640, margin: "0 auto", width: "100%", fontSize: 15 }}>
        <div className={v6.head}>
          <div className={v6.eyebrow}>{title}</div>
          {back}
        </div>
        {children}
      </div>
    );
  }
  return (
    <div className={v6.page}>
      <div className={v6.hero}>
        <div>
          <div className={v6.eyebrow}>Keryx {IS_TESTNET ? "testnet" : "mainnet"}</div>
          <h1>{title}</h1>
          <div className={v6.lead}>{lead}</div>
        </div>
        {back}
      </div>
      <div className={v6.grid}>
        <div className={v6.stack}>{children}</div>
        <WalletSoftware />
      </div>
    </div>
  );
}

const Err = ({ children }: { children: React.ReactNode }) => <div className={`${v6.notice} ${v6.error}`}>{children}</div>;

// ── Password fields (shared by Create + Import) ───────────────────────────────

function PasswordFields({
  name, setName, password, setPassword, confirm, setConfirm,
}: {
  name: string;     setName:     (v: string) => void;
  password: string; setPassword: (v: string) => void;
  confirm: string;  setConfirm:  (v: string) => void;
}) {
  return (
    <>
      <Field label="Wallet name (optional)">
        <StyledInput value={name} onChange={(v) => setName(v.slice(0, MAX_WALLET_NAME))} placeholder="For example: Mining" />
      </Field>
      <Field label="Session password (min. 6 characters)">
        <StyledInput type="password" value={password} onChange={setPassword} placeholder="••••••••" />
      </Field>
      <Field label="Confirm password">
        <StyledInput type="password" value={confirm} onChange={setConfirm} placeholder="••••••••" />
        {confirm && password !== confirm && (
          <div className={v6.note} style={{ color: "var(--mx-error)" }}>Passwords don&apos;t match.</div>
        )}
      </Field>
    </>
  );
}

// ── Home screen ───────────────────────────────────────────────────────────────

function HomeScreen({ onCreate, onImport, onBack }: { onCreate: () => void; onImport: () => void; onBack?: () => void }) {
  return (
    <Screen title="Keryx Wallet" lead="A client-side wallet: private keys stay in your browser and never leave your machine." onBack={onBack}>
      <section className={v6.panel}>
        <h3>Open a wallet</h3>
        <Btn onClick={onCreate}>Create a new wallet</Btn>
        <Btn onClick={onImport} ghost>Import with mnemonic phrase</Btn>
      </section>
    </Screen>
  );
}

// ── Create flow ───────────────────────────────────────────────────────────────

function CreateScreen({ onBack }: { onBack: () => void }) {
  const { setup } = useWallet();
  const [mnemonic]          = useState(() => createMnemonic());
  const [confirmed, setConfirmed] = useState(false);
  const [copied, setCopied]       = useState(false);
  const [name, setName]           = useState("");
  const [password, setPassword]   = useState("");
  const [confirm, setConfirm]     = useState("");
  const [loading, setLoading]     = useState(false);
  const [error, setError]         = useState("");

  const key = (() => {
    try { return deriveKey(mnemonic); } catch { return null; }
  })();

  const canSetup = confirmed && password.length >= 6 && password === confirm && !loading;

  function handleCopy() {
    navigator.clipboard.writeText(mnemonic).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  async function handleSetup() {
    if (!canSetup) return;
    setLoading(true);
    setError("");
    try {
      await setup(mnemonic, password, name);
    } catch (e) {
      setError(String(e));
      setLoading(false);
    }
  }

  return (
    <Screen title="New wallet" lead="Write the phrase down before anything else: it is the only way to recover your funds." onBack={onBack}>
      <section className={v6.panel}>
        <h3>Mnemonic phrase</h3>
        <span className={v6.label}>24 words, save them in a safe place</span>
        <div className={v6.code} style={{ fontSize: "0.9rem", lineHeight: 1.9, wordBreak: "normal" }}>{mnemonic}</div>
        <div className={v6.actions} style={{ marginTop: 14 }}>
          <button onClick={handleCopy} className={`${v6.btn} ${v6.small}`}>{copied ? "Copied" : "Copy phrase"}</button>
        </div>
        {key && (
          <>
            <span className={v6.label}>Generated address</span>
            <div className={v6.code}>{key.address}</div>
          </>
        )}
        <label className={v6.check}>
          <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
          I have saved my mnemonic phrase. I understand that without it, I cannot recover my funds.
        </label>
      </section>

      {confirmed && (
        <section className={v6.panel}>
          <h3>Session password</h3>
          <p>
            Set a password to protect your wallet in this browser. You&apos;ll use it instead of the
            mnemonic on future visits.
          </p>
          <PasswordFields
            name={name}         setName={setName}
            password={password} setPassword={setPassword}
            confirm={confirm}   setConfirm={setConfirm}
          />
          {error && <Err>{error}</Err>}
          <Btn onClick={handleSetup} disabled={!canSetup}>
            {loading ? "Deriving keys…" : "Open wallet"}
          </Btn>
        </section>
      )}
    </Screen>
  );
}

// ── Import flow ───────────────────────────────────────────────────────────────

function ImportScreen({ onBack }: { onBack: () => void }) {
  const { setup } = useWallet();
  const [mnemonic, setMnemonic] = useState("");
  const [name, setName]         = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm]   = useState("");
  const [loading, setLoading]   = useState(false);
  const [error, setError]       = useState("");

  const mnemonicOk = isValidMnemonic(mnemonic.trim());
  const canSetup   = mnemonicOk && password.length >= 6 && password === confirm && !loading;

  async function handleSetup() {
    if (!canSetup) return;
    setLoading(true);
    setError("");
    try {
      await setup(mnemonic.trim(), password, name);
    } catch (e) {
      setError(String(e));
      setLoading(false);
    }
  }

  return (
    <Screen title="Import wallet" lead="Restore a wallet from its mnemonic phrase. The phrase is processed in your browser only." onBack={onBack}>
      <section className={v6.panel}>
        <h3>Mnemonic phrase</h3>
        <Field label="12 or 24 words">
          <StyledInput
            value={mnemonic}
            onChange={(v) => { setMnemonic(v); setError(""); }}
            placeholder="word1 word2 word3 …"
            rows={3}
          />
          {mnemonic.trim() && !mnemonicOk && (
            <div className={v6.note} style={{ color: "var(--mx-error)" }}>
              Invalid mnemonic: check spelling and word count.
            </div>
          )}
        </Field>

        {mnemonicOk && (
          <PasswordFields
            name={name}         setName={setName}
            password={password} setPassword={setPassword}
            confirm={confirm}   setConfirm={setConfirm}
          />
        )}

        {error && <Err>{error}</Err>}

        <Btn onClick={handleSetup} disabled={!canSetup}>
          {loading ? "Deriving keys…" : "Open wallet"}
        </Btn>
        <div className={v6.note}>
          The password is never stored. Your other saved wallets are kept.
        </div>
      </section>
    </Screen>
  );
}

// ── Unlock a saved wallet ─────────────────────────────────────────────────────

export const REMOVE_WARNING =
  "Remove this wallet from this browser? Without its mnemonic phrase, its funds cannot be recovered.";

function UnlockScreen({ onAdd }: { onAdd: () => void }) {
  const { wallets, unlock, rename, remove } = useWallet();
  const [picked, setPicked]     = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [loading, setLoading]   = useState(false);
  const [error, setError]       = useState("");
  const current = wallets.find((w) => w.id === picked) ?? wallets[0];

  function pick(id: string) {
    setPicked(id);
    setPassword("");
    setError("");
  }

  async function handleUnlock() {
    if (!password || loading) return;
    setLoading(true);
    setError("");
    try {
      if (await unlock(current.id, password)) return;
      setError("Wrong password.");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
    setLoading(false);
  }

  function handleRename() {
    const name = window.prompt("Name of this wallet", current.name);
    if (name?.trim()) rename(current.id, name);
  }

  function handleRemove() {
    if (!window.confirm(`${current.name}${current.address ? `\n${current.address}` : ""}\n\n${REMOVE_WARNING}`)) return;
    remove(current.id);
    pick("");
  }

  return (
    <Screen title="Wallet locked" lead="Pick a wallet and enter its password to continue.">
      <section className={v6.panel}>
        <h3>{wallets.length > 1 ? "Your wallets" : "Unlock"}</h3>
        <div className={v6.wallets} role="radiogroup" aria-label="Saved wallets">
          {wallets.map((w) => (
            <label key={w.id}>
              <input
                type="radio"
                name="wallet"
                checked={w.id === current.id}
                disabled={loading}
                onChange={() => pick(w.id)}
              />
              <span>
                <b>{w.name}</b>
                <small>{w.address ?? "Address shown once unlocked"}</small>
              </span>
            </label>
          ))}
        </div>
        <form onSubmit={(e) => { e.preventDefault(); handleUnlock(); }} style={{ display: "block", margin: 0 }}>
          <Field label={`Password of ${current.name}`}>
            <StyledInput
              type="password"
              value={password}
              onChange={(v) => { setPassword(v); setError(""); }}
              placeholder="••••••••"
            />
          </Field>
          {error && <Err>{error}</Err>}
          <button type="submit" disabled={!password || loading} className={`${v6.btn} ${v6.primary} ${v6.block}`}>
            {loading ? "Decrypting…" : "Unlock"}
          </button>
        </form>
        <div className={v6.actions}>
          <button onClick={onAdd} disabled={loading} className={`${v6.btn} ${v6.small}`}>Add a wallet</button>
          <button onClick={handleRename} disabled={loading} className={`${v6.btn} ${v6.small}`}>Rename</button>
          <button onClick={handleRemove} disabled={loading} className={`${v6.btn} ${v6.small} ${v6.danger}`}>Remove</button>
        </div>
      </section>
    </Screen>
  );
}

// ── Public component ──────────────────────────────────────────────────────────

type Flow = "home" | "add" | "create" | "import";

// Temporarily disable wallet access (create / import / unlock) while the chain
// re-syncs and the explorer DB backfills, to keep API load off the indexer.
// Flip back to false to re-enable the wallet.
const WALLET_DISABLED = false;

function MaintenanceScreen() {
  return (
    <Screen title="Wallet unavailable" lead="The wallet is paused while the network re-syncs and the explorer rebuilds its index.">
      <section className={v6.panel}>
        <h3>Temporarily unavailable</h3>
        <p>
          Your funds are safe on-chain: this only disables the in-browser wallet here. Please check
          back shortly.
        </p>
      </section>
    </Screen>
  );
}

export default function WalletUnlock({ page = false }: { page?: boolean }) {
  return (
    <FullPage.Provider value={page}>
      <Screens />
    </FullPage.Provider>
  );
}

function Screens() {
  const { wallet, wallets, reopening } = useWallet();
  const [flow, setFlow] = useState<Flow>("home");

  if (WALLET_DISABLED) return <MaintenanceScreen />;

  if (wallet || reopening) return null;

  const saved = wallets.length > 0;
  if (saved && flow === "home") return <UnlockScreen onAdd={() => setFlow("add")} />;

  const back = () => setFlow(saved ? "add" : "home");
  if (flow === "create") return <CreateScreen onBack={back} />;
  if (flow === "import") return <ImportScreen onBack={back} />;

  return (
    <HomeScreen
      onCreate={() => setFlow("create")}
      onImport={() => setFlow("import")}
      onBack={saved ? () => setFlow("home") : undefined}
    />
  );
}
