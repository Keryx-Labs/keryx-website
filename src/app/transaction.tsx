/**
 * Inference part of a transaction record: what an AiRequest or an AiResponse carries in the
 * clear and, for whoever holds the key, its text, decrypted in the browser.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { api, sompiToKrx, type InferenceResult, type Transaction } from "@/lib/api";
import { useWallet, WalletProvider } from "@/context/WalletContext";
import WalletUnlock from "@/components/WalletUnlock";
import {
  AI_REQUEST_HEADER_LEN,
  bytesToHex,
  cohortSeed,
  deriveRequestSecret,
  hexToBytes,
  inflateAnswer,
  isKeylessEnvelope,
  namedEscrows,
  openOwnPromptBytes,
  openResponseInflated,
  parseAiResponse,
} from "@/lib/privateInference";
import { ALL_MODELS, IGNITION_ACTIVATION_DAA } from "@/lib/lineup";
import {
  decisionAnswerText,
  decisionRequestText,
  decodeDecisionAnswer,
  decodeDecisionRequest,
  type DecisionRequest,
} from "@/lib/decision";
import v6 from "@/v6";

declare global {
  interface Window {
    keryxTx?: { tx: Transaction; kind: "request" | "answer" };
  }
}

// Models served before the current lineups.
const MODEL_NAMES: Record<string, string> = {
  b8bdc01fa407eab943e4fefc807483b39f8142785256049e1f559698a5284746: "Qwen3.6-27B",
  "918570a84e9e18322110170332f80a9225e078ca7fc7b54fcda3a7f45ab65810": "DeepSeek-V4-Flash",
  d42fa6ee00e07d49b046090a56af0e7bd61025937c502e2c574a72874c350d24: "Qwen3-8B",
  "8c2fea600f0eefe7048741a5119cb7be303037f59fc026e48382658f23581e0a": "Mistral-7B-v0.3",
  ...Object.fromEntries(ALL_MODELS.map((m) => [m.id, m.model])),
};

// Request envelope: magic 4, version 1, ephemeral key 33, nonce 12, recipient count 1, then
// 80 bytes per recipient (escrow key 32 + wrapped root key 48).
const ENVELOPE_HEADER_LEN = 51;
const RECIPIENT_ENTRY_LEN = 80;
const ENVELOPE_VERSION_IN_PARTS = 3;

const count = (n: number) => n.toLocaleString("en-US");
const plural = (n: number, word: string) => `${count(n)} ${word}${n === 1 ? "" : "s"}`;
const txLink = (id: string) => `?tx=${id}`;

interface ParsedRequest {
  modelId: string;
  maxTokens: number;
  rewardSompi: number;
  feeSompi: number;
  /** Escrow keys the prompt is sealed to, none for a keyless one; null for a public prompt. */
  recipients: string[] | null;
  /** The sealed prompt travels in separate transactions. */
  inParts: boolean;
  publicPrompt: Uint8Array | null;
}

function parseRequest(payload: Uint8Array): ParsedRequest | null {
  if (payload.length < AI_REQUEST_HEADER_LEN) return null;
  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  const prompt = payload.subarray(AI_REQUEST_HEADER_LEN);
  const sealed =
    prompt.length >= ENVELOPE_HEADER_LEN && bytesToHex(prompt.subarray(0, 4)) === "004b5850";
  let recipients: string[] | null = null;
  if (sealed) {
    const n = isKeylessEnvelope(prompt) ? 0 : prompt[ENVELOPE_HEADER_LEN - 1];
    if (prompt.length < ENVELOPE_HEADER_LEN + n * RECIPIENT_ENTRY_LEN) return null;
    recipients = isKeylessEnvelope(prompt) ? namedEscrows(prompt) : Array.from({ length: n }, (_, i) => {
      const at = ENVELOPE_HEADER_LEN + i * RECIPIENT_ENTRY_LEN;
      return bytesToHex(prompt.subarray(at, at + 32));
    });
  }
  return {
    modelId: bytesToHex(payload.subarray(0, 32)),
    maxTokens: view.getUint32(32, true),
    rewardSompi: Number(view.getBigUint64(36, true)),
    feeSompi: Number(view.getBigUint64(44, true)),
    recipients,
    inParts: sealed && prompt[4] === ENVELOPE_VERSION_IN_PARTS,
    publicPrompt: sealed ? null : prompt,
  };
}

const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

/** The decision an answer carries when its request is a decision, else its text. */
function answerText(bytes: Uint8Array, decision: DecisionRequest | null): string {
  const answer = decision && decodeDecisionAnswer(bytes);
  return (answer && decisionAnswerText(decision, answer)) || decode(bytes);
}

/** Request secrets to try: the pasted one, then the wallet's. */
function candidateSecrets(pastedKey: string, privateKey: string | null, tx: Transaction | null): Uint8Array[] {
  const keys: Uint8Array[] = [];
  // keryx-cli prefixes the key with its schedule, 02 or 03.
  const pasted = pastedKey.replace(/^0[23](?=[0-9a-fA-F]{64}$)/, "");
  if (/^[0-9a-fA-F]{64}$/.test(pasted)) keys.push(hexToBytes(pasted));
  const first = tx?.inputs?.[0];
  if (privateKey && first) {
    keys.push(deriveRequestSecret(privateKey, cohortSeed(first.prev_tx_id, first.prev_output_index)));
  }
  return keys;
}

interface OpenedPrompt {
  text: string;
  decision: DecisionRequest | null;
}

async function openPrompt(secret: Uint8Array, payload: Uint8Array): Promise<OpenedPrompt> {
  const bytes = await inflateAnswer(openOwnPromptBytes(secret, payload));
  const decision = decodeDecisionRequest(bytes);
  return { text: decision ? decisionRequestText(decision) : decode(bytes), decision };
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="record">
      <span>{label}</span>
      <div>{children}</div>
    </div>
  );
}

function TextBlock({ title, text }: { title: string; text: string }) {
  return (
    <div className="txText">
      <h4>{title}</h4>
      <pre>{text}</pre>
    </div>
  );
}

/** Name of a model, read from the chain's publications when the site does not know it. */
function Model({ id }: { id: string }) {
  const [published, setPublished] = useState<string | null>(null);
  useEffect(() => {
    if (MODEL_NAMES[id] || IGNITION_ACTIVATION_DAA === null) return;
    let cancelled = false;
    api.rewardGrids().then(
      (grids) => {
        if (!cancelled) setPublished(grids.models.find((m) => m.model_id === id)?.name ?? null);
      },
      () => {},
    );
    return () => {
      cancelled = true;
    };
  }, [id]);
  return <>{MODEL_NAMES[id] ?? published ?? id}</>;
}

/** Where the key comes from: the unlocked wallet, or a key printed by keryx-cli. */
function KeyControls({ pasted, setPasted }: { pasted: string; setPasted: (v: string) => void }) {
  const { wallet } = useWallet();
  const [unlocking, setUnlocking] = useState(false);
  return (
    <div className="txKey">
      <p>
        Only the requester and the miners of the model can read this.{" "}
        {wallet
          ? "The unlocked wallet does not hold its key."
          : "If it is yours, unlock your wallet: the text is decrypted in your browser and nothing is sent."}
      </p>
      {!wallet &&
        (unlocking ? (
          <WalletUnlock />
        ) : (
          <button className={`${v6.btn} ${v6.primary}`} onClick={() => setUnlocking(true)}>
            Unlock wallet
          </button>
        ))}
      <label>
        <span className={v6.label}>Sent with keryx-cli? Paste the root key it printed</span>
        <input
          className={v6.input}
          value={pasted}
          onChange={(e) => setPasted(e.target.value.trim())}
          placeholder="64 hex characters"
          spellCheck={false}
          autoComplete="off"
        />
      </label>
      {pasted.length >= 64 && <p className={v6.error}>This key does not open it.</p>}
    </div>
  );
}

const Decrypted = () => (
  <p className="note">Decrypted in your browser with your key. Nothing was sent.</p>
);

interface OpenedAnswer {
  responder: string;
  text: string;
  readable: boolean;
}

function RequestPanel({ tx }: { tx: Transaction }) {
  const { wallet } = useWallet();
  const privateKey = wallet?.key.privateKeyHex ?? null;
  const [inference, setInference] = useState<InferenceResult | null>(null);
  const [pasted, setPasted] = useState("");
  // Transaction of each answer, by "block:responder": the index only keeps the block.
  const [answerTxs, setAnswerTxs] = useState<Record<string, string>>({});
  const readBlocks = useRef(new Set<string>());
  const [opened, setOpened] = useState<{ prompt: OpenedPrompt | null; answers: OpenedAnswer[] } | null>(null);
  const [publicPrompt, setPublicPrompt] = useState("");

  const payload = useMemo(() => hexToBytes(tx.payload_hex), [tx]);
  const request = useMemo(() => parseRequest(payload), [payload]);

  useEffect(() => {
    let cancelled = false;
    const load = () =>
      api.inferenceResult(tx.tx_id).then(
        (r) => {
          // Unchanged data keeps its identity, so nothing is decrypted again.
          if (!cancelled) setInference((old) => (JSON.stringify(old) === JSON.stringify(r) ? old : r));
        },
        () => {},
      );
    load();
    const id = setInterval(load, 10_000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [tx]);

  useEffect(() => {
    if (!inference) return;
    const blocks = new Set(inference.sealed_responses.map((r) => r.block_hash));
    if (!inference.sealed && inference.result_block_hash) blocks.add(inference.result_block_hash);
    for (const block of blocks) {
      if (readBlocks.current.has(block)) continue;
      readBlocks.current.add(block);
      api.blockTxs(block).then(
        (txs) => {
          const found: Record<string, string> = {};
          for (const t of txs) {
            if (!t.payload_hex?.startsWith(tx.tx_id)) continue;
            const answer = parseAiResponse(hexToBytes(t.payload_hex));
            if (!answer) continue;
            found[`${block}:${answer.responderEscrowHex ?? ""}`] = t.tx_id;
            found[block] = t.tx_id;
          }
          setAnswerTxs((old) => ({ ...old, ...found }));
        },
        () => readBlocks.current.delete(block),
      );
    }
  }, [inference, tx]);

  useEffect(() => {
    if (request?.publicPrompt) inflateAnswer(request.publicPrompt).then((b) => setPublicPrompt(decode(b)));
  }, [request]);

  useEffect(() => {
    if (!request?.recipients) return;
    let cancelled = false;
    (async () => {
      for (const secret of candidateSecrets(pasted, privateKey, tx)) {
        const prompt = request.inParts ? null : await openPrompt(secret, payload).catch(() => null);
        if (!prompt && !request.inParts) continue;
        const answers = await Promise.all(
          (inference?.sealed_responses ?? []).map(async (r): Promise<OpenedAnswer> => {
            const body = hexToBytes(r.body);
            try {
              const bytes = await openResponseInflated(secret, tx.tx_id, r.responder_pubkey, body);
              return { responder: r.responder_pubkey, text: answerText(bytes, prompt?.decision ?? null), readable: true };
            } catch {
              // A miner that could not open the request answers with a plain body.
              return { responder: r.responder_pubkey, text: decode(body).slice(0, 500), readable: false };
            }
          }),
        );
        // Without the prompt, only an answer it opens tells that the key is right.
        if (!prompt && !answers.some((a) => a.readable)) continue;
        if (!cancelled) setOpened({ prompt, answers });
        return;
      }
      if (!cancelled) setOpened(null);
    })();
    return () => {
      cancelled = true;
    };
  }, [request, payload, pasted, privateKey, inference, tx]);

  if (!request) return null;
  const sealed = request.recipients !== null;
  const responses = inference?.sealed_responses ?? [];
  const answered = inference?.status === "completed";
  const publicAnswerTx = !sealed && inference?.result_block_hash && answerTxs[inference.result_block_hash];

  return (
    <>
      <h3>AI request</h3>
      <Row label="Privacy">
        {sealed
          ? "Sealed: the prompt and the answers are encrypted end to end"
          : "Public: the prompt is readable by anyone"}
      </Row>
      <Row label="Model">
        <Model id={request.modelId} />
      </Row>
      <Row label="Token cap">{count(request.maxTokens)}</Row>
      <Row label="Reward">{sompiToKrx(request.rewardSompi)} KRX, drawn among the answers that pass their audit</Row>
      <Row label="Priority fee">{sompiToKrx(request.feeSompi)} KRX, burned</Row>
      {request.recipients && (
        <Row label="Sealed to">
          {request.recipients.length === 0 ? (
            "The miners drawn to answer it, who get the key after the draw"
          ) : (
            <details>
              <summary>{plural(request.recipients.length, "miner")} of the model</summary>
              {request.recipients.map((key) => (
                <div key={key}>{key}</div>
              ))}
            </details>
          )}
        </Row>
      )}
      <Row label="Status">
        {!inference
          ? "…"
          : !answered
            ? "No answer yet"
            : "Answered" +
              (inference.result_daa_score != null ? ` at DAA ${count(inference.result_daa_score)}` : "") +
              (responses.length ? ` · ${plural(responses.length, "sealed answer")}` : "")}
      </Row>
      {responses.map((r) => {
        const id = answerTxs[`${r.block_hash}:${r.responder_pubkey}`];
        return (
          <Row key={r.responder_pubkey} label="Answered by">
            {r.responder_pubkey}
            <small>
              {plural(r.body.length / 2, "byte")} sealed ·{" "}
              <a href={`?block=${r.block_hash}`}>block</a>
              {id && (
                <>
                  {" · "}
                  <a href={txLink(id)}>answer {id}</a>
                </>
              )}
            </small>
          </Row>
        );
      })}
      {publicAnswerTx && (
        <Row label="Answer transaction">
          <a href={txLink(publicAnswerTx)}>{publicAnswerTx}</a>
        </Row>
      )}

      {!sealed ? (
        <>
          <TextBlock title="Prompt" text={publicPrompt} />
          {inference?.result_text ? (
            <TextBlock title="Answer" text={inference.result_text} />
          ) : (
            inference?.ipfs_url?.startsWith("https://") && (
              <p>
                <a className="textlink" href={inference.ipfs_url} target="_blank" rel="noopener noreferrer">
                  Answer on IPFS
                </a>
              </p>
            )
          )}
        </>
      ) : opened ? (
        <>
          <Decrypted />
          {opened.prompt ? (
            <TextBlock
              title={opened.prompt.decision ? "Decision request" : "Prompt as sent, with its conversation"}
              text={opened.prompt.text}
            />
          ) : (
            <p className="note">This prompt was sent in several transactions and is not shown here.</p>
          )}
          {opened.answers.map((a) => (
            <TextBlock
              key={a.responder}
              title={`${a.readable ? "Answer" : "Unreadable answer"} from ${a.responder}`}
              text={a.text}
            />
          ))}
        </>
      ) : (
        <KeyControls pasted={pasted} setPasted={setPasted} />
      )}
    </>
  );
}

function delay(ms: number): string {
  if (ms < 1000) return "< 1 s";
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, "0")} s`;
}

function AnswerPanel({ tx }: { tx: Transaction }) {
  const { wallet } = useWallet();
  const privateKey = wallet?.key.privateKeyHex ?? null;
  const [pasted, setPasted] = useState("");
  const [requestTx, setRequestTx] = useState<Transaction | null>(null);
  const [text, setText] = useState<string | null>(null);

  const answer = useMemo(() => parseAiResponse(hexToBytes(tx.payload_hex)), [tx]);
  const request = useMemo(
    () => (requestTx?.payload_hex ? parseRequest(hexToBytes(requestTx.payload_hex)) : null),
    [requestTx],
  );

  // The request holds what the answer does not: model, cap, reward and the seed of the key.
  useEffect(() => {
    if (answer) api.transaction(answer.requestIdHex).then(setRequestTx, () => {});
  }, [answer]);

  useEffect(() => {
    const body = answer?.privateBody;
    const responder = answer?.responderEscrowHex;
    if (!body || !responder) return;
    let cancelled = false;
    (async () => {
      for (const secret of candidateSecrets(pasted, privateKey, requestTx)) {
        const bytes = await openResponseInflated(secret, answer.requestIdHex, responder, body).catch(() => null);
        if (!bytes) continue;
        const prompt = requestTx ? await openPrompt(secret, hexToBytes(requestTx.payload_hex)).catch(() => null) : null;
        if (!cancelled) setText(answerText(bytes, prompt?.decision ?? null));
        return;
      }
      if (!cancelled) setText(null);
    })();
    return () => {
      cancelled = true;
    };
  }, [answer, requestTx, pasted, privateKey]);

  if (!answer) return null;
  const sealed = answer.privateBody !== null;
  return (
    <>
      <h3>AI answer</h3>
      <Row label="Privacy">
        {sealed ? "Sealed: encrypted to the requester" : "Public: the answer is published on IPFS"}
      </Row>
      <Row label="Answers request">
        <a href={txLink(answer.requestIdHex)}>{answer.requestIdHex}</a>
      </Row>
      {request && (
        <>
          <Row label="Model">
            <Model id={request.modelId} />
          </Row>
          <Row label="Token cap">{count(request.maxTokens)}</Row>
          <Row label="Reward">{sompiToKrx(request.rewardSompi)} KRX, drawn among the answers that pass their audit</Row>
        </>
      )}
      {requestTx?.block && tx.block && (
        <Row label="After request">
          {delay(Math.max(0, tx.block.timestamp_ms - requestTx.block.timestamp_ms))}
          <small>Between the two blocks, not the requester's wait</small>
        </Row>
      )}
      <Row label="Responder">
        {answer.responderEscrowHex ?? "Unsigned"}
        {answer.responderEscrowHex && <small>Escrow key that signs the answer</small>}
      </Row>
      {answer.privateBody && <Row label="Sealed body">{plural(answer.privateBody.length, "byte")}</Row>}
      {sealed &&
        (text !== null ? (
          <>
            <Decrypted />
            <TextBlock title="Answer" text={text} />
          </>
        ) : (
          <KeyControls pasted={pasted} setPasted={setPasted} />
        ))}
    </>
  );
}

const record = window.keryxTx;
const root = document.getElementById("tx-app");
if (record && root) {
  createRoot(root).render(
    <WalletProvider>
      {record.kind === "request" ? <RequestPanel tx={record.tx} /> : <AnswerPanel tx={record.tx} />}
    </WalletProvider>,
  );
}
