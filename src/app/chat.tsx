import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { api, AiProviders, sompiToKrx, UtxoEntry } from "@/lib/api";
import {
  buildInferenceTx, buildRequestPartTx, inferenceChangeFits, IS_TESTNET, selectInferenceUtxos, SUBNETWORK_ID_AI_REQUEST,
} from "@/lib/wallet";
import { broadcastSpend, conflictingOutpoint, isCohortChange, spendableUtxos } from "@/lib/broadcast";
import {
  bytesToHex, cohortSeed, compressBytes, compressPrompt, deriveRequestSecret, hexToBytes, maxKeylessPromptLen, maxPrivatePromptLen, maxRequestPayloadLen, namedMiners, openResponseBytes,
  openResponseText, releaseKeyPayloadHex, requestPartPayloadHex, sealRecipients, sealRequest, sealRequestInParts, sealRequestKeyless, SUBNETWORK_ID_AI_REQUEST_PART,
  type SealRequestArgs,
} from "@/lib/privateInference";
import { decodeDecisionAnswer, DecisionKind, encodeDecisionRequest, formatDecision, MAX_DECISION_OPTIONS, parseOptions } from "@/lib/decision";
import { announcedTokens, isH19Active, isIgnitionActive, KRX_RATE_INITIAL, lineupAt, modelLabel, requestPriceH19, setPublishedGrids, TierModel, IGNITION_ACTIVATION_DAA } from "@/lib/lineup";
import { decisionTokenEstimate, tokenEstimate } from "@/lib/tokenEstimate";
import {
  byteLength, ChatMessage, composePrompt, Conversation, loadConversations, saveConversations,
} from "@/lib/chatStore";
import { buildKeryxContext, fetchLiveFacts, isKeryxQuestion, namesKeryx } from "@/lib/keryxContext";
import { replyLanguageLine } from "@/lib/language";
import { BLOCKED_MINOR_MESSAGE, isBlockedMinorSexual } from "@/lib/contentGuard";
import {
  admitsNoKnowledge, buildWebContext, DEFAULT_WEB_ENDPOINT, isSearchRequest, loadWebEndpoint, loadWebMode, saveWebEndpoint, saveWebMode,
  searchWeb, stripWebPrefix, wantsWeb, WebMode,
} from "@/lib/webSearch";
import { useWallet } from "@/context/WalletContext";
import WalletUnlock from "@/components/WalletUnlock";
import v6 from "@/v6";
import { createRoot } from "react-dom/client";
import { WalletProvider } from "@/context/WalletContext";

// Mirrors the node's `private_inference_activation` on this network.
const PRIVATE_INFERENCE_ACTIVATION_DAA = IS_TESTNET ? 1 : 121_985_000;
// Key schedule 2 of private inference from the H15 gate on (miners from 0.5.8 open both).
const KEY_SCHEDULE_2_DAA = IS_TESTNET ? 1 : 140_115_000;
// Mirrors the API's pause window around the H15 activation: [start, end), none on testnet.
const H15_PAUSE: [number, number] | null = IS_TESTNET ? null : [140_079_000, 140_118_000];

const MIN_PRIORITY_FEE_SOMPI = 30_000_000; // 0.3 KRX — network minimum
const TOKEN_STEP_SOMPI = 5_000_000; // 0.05 KRX per 64-token increment — consensus
// From the private-inference hardfork (H14) the reward is fixed per model (the tier is the
// index), no token surcharge. The priority fee comes on top.
const FLAT_PRICE_ACTIVATION_DAA = PRIVATE_INFERENCE_ACTIVATION_DAA;
// Before it, the H14 lineup paid a base per tier plus the token surcharge.
const LEGACY_BASE_SOMPI = [100_000_000, 150_000_000, 200_000_000, 250_000_000, 400_000_000];
// Under the flat price the cap is only a technical bound: what fits in the tier's context next to
// the prompt. Before First Contact every engine holds 32k and answers stay under 2 048 tokens;
// from it each tier holds its own context and answers may reach 4 096 tokens.
const LEGACY_CONTEXT_TOKENS = 32_768;
const capTokensFor = (h19: boolean) => (h19 ? 4_096 : 2_048);
const contextFor = (model: TierModel, h19: boolean) => (h19 && model.context ? model.context : LEGACY_CONTEXT_TOKENS);
// Tokens kept free beside the prompt and the answer (chat template, tokenizer drift).
// Densest an attached facts or web block reads, in bytes per estimated token.
const ATTACHED_BYTES_PER_TOKEN = 2.5;
const CONTEXT_MARGIN_TOKENS = 512;
const BYTES_PER_TOKEN = 3;
const MAX_TOKENS_CHOICES = [64, 128, 256, 512, 1024, 2048, 4096];
// Auto mode: the default cap, raised only when the message plainly asks for more. The cap is not
// a target (the model stops on its own), a larger one only costs the token surcharge.
const AUTO_DEFAULT_TOKENS = 256;
const AUTO_MEDIUM_TOKENS = 1024;
const AUTO_LONG_TOKENS = 2048;
const AUTO_MEDIUM =
  /(?<!\p{L})(explain|describe|compare|list|write|code|implement|script|summari[sz]e|translate|advantages|differences|pros and cons|explique[rz]?|décri[srt]|comparer?|liste[rz]?|écri[srt]|rédige[rz]?|résume[rz]?|tradui[rst]|avantages|différences)(?!\p{L})/iu;
const AUTO_LONG =
  /(?<!\p{L})(essay|article|in[- ]depth|detailed|comprehensive|step[- ]by[- ]step|complete guide|full (code|program|implementation)|en détail|détaillée?s?|approfondie?|guide complet|étape par étape)(?!\p{L})/iu;
const CONTINUE_PROMPT = "Continue exactly where you stopped.";
// Keryx facts (live numbers, whitepaper excerpts, explorer lookups) sent with a question about Keryx.
const FACTS_BUDGET_BYTES = 9_000;
// Web search results sent with a question that needs them; the smallest block worth sending.
const WEB_BUDGET_BYTES = 2_600;
const WEB_MIN_BYTES = 700;
const POLL_MS = 2_000;
// Ignition: miners drawn per round, how often a pending request is checked for a draw, the age a
// draw must reach before its key is sent, and the wait before a key no block took is sent again.
const DRAWN_MINERS = 3;
const KEY_POLL_MS = 1_000;
const KEY_WINDOW_DAA = 600;
const KEY_DEPTH_DAA = 20;
const KEY_RESEND_MS = 5_000;
// A cohort seen this recently still counts when a fresh read comes back empty for a moment.
const COHORT_MEMORY_MS = 5 * 60 * 1000;
const PENDING_TIMEOUT_MS = 15 * 60 * 1000;
// After the first answer opens, how long the other miners get before the majority is picked.
const MAJORITY_WAIT_MS = 5_000;

/** Installs the models and prices published on chain, where Ignition is scheduled. */
const loadPublishedGrids = (): Promise<void> =>
  IGNITION_ACTIVATION_DAA === null ? Promise.resolve() : api.rewardGrids().then(setPublishedGrids).catch(() => {});

const MODEL_KEY = "keryx.chat.model";

/** Name of the model the user last picked, if any. */
function loadChosenModel(): string | null {
  try {
    return localStorage.getItem(MODEL_KEY);
  } catch {
    return null;
  }
}

function saveChosenModel(name: string): void {
  try {
    localStorage.setItem(MODEL_KEY, name);
  } catch {
    // Browser storage refused: the choice lasts for this page only.
  }
}
// The models respell the ticker when it recurs in the prompt (KRC, KRIX, KRYX, KXR, KTX…); shown as KRX.
const TICKER_RESPELLINGS = /(?<![\p{L}\d])(T?)K(?:R[A-Z]{1,2}|[A-Z]?X|[A-Z]R[A-Z]?)(?![\p{L}\d])/gu;
const KNOWN_ACRONYMS = new Set(["KYC", "KPI", "KVM", "KHZ", "KWH", "KMH", "KGS", "KEY", "KIT"]);
function normalizeTicker(text: string): string {
  return text
    .replace(/\b(T-)?K-R-X\b/g, (_m: string, t: string | undefined) => (t ? "TKRX" : "KRX"))
    .replace(TICKER_RESPELLINGS, (word: string, t: string) =>
      KNOWN_ACRONYMS.has(word.replace(/^T/, "")) || word === `${t}KRX` ? word : `${t}KRX`
    );
}
const rewardFor = (model: TierModel, maxTokens: number, flat: boolean) =>
  flat ? Math.round(model.minKrx * 1e8) : (LEGACY_BASE_SOMPI[model.tier] ?? 0) + Math.ceil(maxTokens / 64) * TOKEN_STEP_SOMPI;
/** Attempts per request part before the request is given up. */
const PART_ATTEMPTS = 3;
/** Times a request is sealed: again when its miners changed, or when a coin it spends was already used. */
const SEAL_ATTEMPTS = 4;
/** Largest prompt an H19 request to `model` sends in parts: two sealed bytes per token of its context. */
const splitRoomFor = (model: TierModel) => (model.context ? 2 * model.context - 16 : 0);
const flatCapFor = (model: TierModel, h19: boolean, promptBytes: number) =>
  Math.max(256, Math.min(capTokensFor(h19), contextFor(model, h19) - Math.ceil(promptBytes / BYTES_PER_TOKEN) - 128));
/** Prompt bytes the context takes next to a full-length answer. */
const promptBudgetFor = (model: TierModel, h19: boolean) =>
  (contextFor(model, h19) - capTokensFor(h19) - CONTEXT_MARGIN_TOKENS) * BYTES_PER_TOKEN;
/** The miner is stateless and the model has no clock: every prompt opens with the time. */
function dateLineOf(clock: Date): string {
  return `Current date and time: ${clock.toUTCString().replace(/:\d\d GMT$/, " UTC")} (${clock.toISOString().slice(0, 10)}). ` +
    "Mention it only when the question is about the date, the day or the time.\n\n";
}
/** Placed right before the conversation: the blocks above are in English, the user may not be. */
const guidanceFor = (web: boolean) =>
  "Reply in the language of the user's message below, whatever the language of the material above. " +
  "Do not introduce yourself and do not describe the Keryx network unless the user asks about it. " +
  (web
    ? "\n\n"
    : "No web search was made for this message: never claim you searched the web, cite online sources " +
      "or give live figures you do not have.\n\n");
/** Last line of the prompt: the reply language, written in that language. */
function replyTailOf(question: string): string {
  const line = replyLanguageLine(question);
  return line ? `\n\n${line}` : "";
}
/** Earlier exchanges a message carries; a retry with the web leaves the last one out. */
const historyOf = (thread: ChatMessage[], retryWeb: boolean) =>
  (retryWeb ? thread.slice(0, -1) : thread)
    .filter((m) => m.status === "answered" && m.answer && !m.decision)
    .map((m) => ({ question: m.question, answer: m.answer as string }));
/** Whether a typed message is searched. One naming Keryx is answered from the Keryx facts unless a search is asked for. */
function plansWeb(text: string, mode: WebMode): boolean {
  const keryxOnly = namesKeryx(text) && !isSearchRequest(text) && stripWebPrefix(text) === text.trim();
  return mode !== "off" && (mode === "on" || (!keryxOnly && wantsWeb(text)));
}
interface Override {
  question: string;
  maxTokens: number;
  retryWeb?: boolean;
}
interface BuiltPrompt {
  encoded: string | Uint8Array;
  /** Prompt tokens the request announces. */
  promptTokens: number;
  used: number;
  factsBlock: string;
  sources: ChatMessage["sources"];
  tokens: number;
}

const newId = () => bytesToHex(crypto.getRandomValues(new Uint8Array(8)));
const titleOf = (question: string) => (question.length > 42 ? question.slice(0, 42).trimEnd() + "…" : question);

function estimateMaxTokens(text: string): number {
  if (AUTO_LONG.test(text)) return AUTO_LONG_TOKENS;
  if (AUTO_MEDIUM.test(text)) return AUTO_MEDIUM_TOKENS;
  return AUTO_DEFAULT_TOKENS;
}

/** The most frequent answer text; on a tie, the one that arrived first. */
/** Groups decisions by the chosen option, since scores differ slightly between GPUs, and chat answers by text. */
function majorityAnswer(answers: { text: string; responder: string; choice?: number }[]): { text: string; responder: string; count: number } {
  const group = (a: { text: string; choice?: number }) => (a.choice === undefined ? `text:${a.text.trim()}` : `choice:${a.choice}`);
  const counts = new Map<string, number>();
  for (const a of answers) counts.set(group(a), (counts.get(group(a)) ?? 0) + 1);
  let best = { text: answers[0].text, responder: answers[0].responder, count: 0 };
  for (const a of answers) {
    const count = counts.get(group(a))!;
    if (count > best.count) best = { text: a.text, responder: a.responder, count };
  }
  return best;
}

/** An answer that used most of its cap and does not end on closing punctuation was likely cut. */
function looksTruncated(m: ChatMessage): boolean {
  if (m.decision) return false;
  const answer = (m.answer ?? "").trim();
  if (!answer) return false;
  return answer.split(/\s+/).length >= m.maxTokens * 0.5 && !/[.!?…。:;»"'”’)\]`*|]$/.test(answer);
}

function minersOf(providers: AiProviders | null, tier: number): number | null {
  if (!providers) return null;
  return new Set(providers.cohort.filter((p) => p.tier === tier).map((p) => p.escrow_pubkey)).size;
}

function elapsed(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, "0")} s`;
}

const markdownComponents = {
  // A remote image would tell its host who reads the answer.
  img: (props: React.ComponentProps<"img">) => (
    <a className="underline" target="_blank" rel="noopener noreferrer" href={typeof props.src === "string" ? props.src : undefined}>{props.alt || "image"}</a>
  ),
  p: (props: React.ComponentProps<"p">) => <p className="mb-3 last:mb-0" {...props} />,
  ul: (props: React.ComponentProps<"ul">) => <ul className="list-disc pl-5 mb-3 last:mb-0" {...props} />,
  ol: (props: React.ComponentProps<"ol">) => <ol className="list-decimal pl-5 mb-3 last:mb-0" {...props} />,
  h1: (props: React.ComponentProps<"h1">) => <h1 className="text-base font-bold mb-2" {...props} />,
  h2: (props: React.ComponentProps<"h2">) => <h2 className="text-base font-bold mb-2" {...props} />,
  h3: (props: React.ComponentProps<"h3">) => <h3 className="font-bold mb-2" {...props} />,
  a: (props: React.ComponentProps<"a">) => (
    <a className="underline" style={{ color: "var(--mx-bright)" }} target="_blank" rel="noopener noreferrer" {...props} />
  ),
  pre: (props: React.ComponentProps<"pre">) => (
    <pre className="mb-3 last:mb-0 p-3 rounded overflow-x-auto text-xs" style={{ background: "#020802", border: "1px solid var(--mx-border)" }} {...props} />
  ),
  code: (props: React.ComponentProps<"code">) => <code style={{ color: "var(--mx-bright)" }} {...props} />,
  table: (props: React.ComponentProps<"table">) => (
    <div className="overflow-x-auto mb-3 last:mb-0"><table className="text-xs border-collapse" {...props} /></div>
  ),
  th: (props: React.ComponentProps<"th">) => <th className="px-2 py-1 text-left" style={{ border: "1px solid var(--mx-border)" }} {...props} />,
  td: (props: React.ComponentProps<"td">) => <td className="px-2 py-1" style={{ border: "1px solid var(--mx-border)" }} {...props} />,
};

function Chat() {
  const { wallet, wallets, lock } = useWallet();
  const walletKey = wallet?.key ?? null;

  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [tier, setTier] = useState(3);
  const [tierChosen, setTierChosen] = useState(false);
  const [tokenMode, setTokenMode] = useState<"auto" | number>("auto");
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [webMode, setWebMode] = useState<WebMode>("auto");
  const [webEndpoint, setWebEndpoint] = useState(DEFAULT_WEB_ENDPOINT);
  const [webSettingsOpen, setWebSettingsOpen] = useState(false);
  const [searching, setSearching] = useState(false);
  const [awaitingChange, setAwaitingChange] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [balance, setBalance] = useState<number | null>(null);
  const [daa, setDaa] = useState(0);
  const [providers, setProviders] = useState<AiProviders | null>(null);
  /** KRX rate of the network; null until the node gave one. */
  const [krxRate, setKrxRate] = useState<number | null>(null);
  // Last non-empty cohort seen per tier, with the wider window read at the same time.
  const lastCohort = useRef<Map<number, { cohort: string[]; window: string[]; at: number }>>(new Map());
  const [nowMs, setNowMs] = useState(0);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [decisionKind, setDecisionKind] = useState<DecisionKind>("yesno");
  const [decisionState, setDecisionState] = useState("");
  const [decisionOptions, setDecisionOptions] = useState("");
  const chosenModel = useRef<string | null>(null);

  // The lineup of the current era; the index is the tier.
  const models = lineupAt(daa);
  const model = models[Math.min(tier, models.length - 1)];

  const conversationsRef = useRef<Conversation[]>([]);
  const keySentAt = useRef<Map<string, number>>(new Map());
  const firstAnswerAt = useRef<Map<string, number>>(new Map());
  conversationsRef.current = conversations;
  const threadEnd = useRef<HTMLDivElement>(null);

  const active = useMemo(() => conversations.find((c) => c.id === activeId) ?? null, [conversations, activeId]);
  const hasPending = conversations.some((c) => c.messages.some((m) => m.status === "pending"));
  const awaitsKey = conversations.some((c) => c.messages.some((m) => m.status === "pending" && m.keyless));

  // ── Local history ──────────────────────────────────────────────────────────

  useEffect(() => {
    setWebMode(loadWebMode());
    setWebEndpoint(loadWebEndpoint());
    chosenModel.current = loadChosenModel();
  }, []);

  // The stored pick holds only while its model is in the current lineup.
  useEffect(() => {
    const t = models.findIndex((m) => m.name === chosenModel.current);
    if (t >= 0) { setTier(t); setTierChosen(true); }
    else { setTierChosen(false); setTier((cur) => Math.min(cur, models.length - 1)); }
  }, [models]);

  useEffect(() => {
    setLoaded(false);
    setConversations([]);
    setActiveId(null);
    setBalance(null);
    setError(null);
    if (!walletKey) return;
    let cancelled = false;
    loadConversations(walletKey.address, walletKey.privateKeyHex).then((stored) => {
      if (cancelled) return;
      setConversations(stored);
      setActiveId(stored[0]?.id ?? null);
      setLoaded(true);
    });
    return () => { cancelled = true; };
  }, [walletKey]);

  useEffect(() => {
    if (!walletKey || !loaded) return;
    saveConversations(walletKey.address, walletKey.privateKeyHex, conversations).catch(() => {
      setError("This browser refused to store the conversation: it will be lost when the page closes.");
    });
  }, [conversations, walletKey, loaded]);

  // ── Chain state ────────────────────────────────────────────────────────────

  useEffect(() => {
    const load = () => {
      // The published models first: the height selects among them.
      loadPublishedGrids().then(() => api.info()).then((info) => setDaa(info.last_daa_score)).catch(() => {});
      api.krxRate().then((r) => setKrxRate(r.active ? r.rate : null)).catch(() => {});
      api.aiProviders().then((p) => {
        setProviders(p);
        for (const t of new Set(p.cohort.map((x) => x.tier))) {
          const cohort = p.cohort.filter((x) => x.tier === t).map((x) => x.escrow_pubkey);
          if (cohort.length > 0) lastCohort.current.set(t, { cohort, window: p.window.filter((x) => x.tier === t).map((x) => x.escrow_pubkey), at: Date.now() });
        }
      }).catch(() => {});
      if (walletKey) api.balance(walletKey.address).then((b) => setBalance(b.balance_sompi)).catch(() => {});
    };
    load();
    const id = setInterval(load, 10_000);
    return () => clearInterval(id);
  }, [walletKey]);

  // Until the user picks one, follow the largest model that has miners.
  useEffect(() => {
    if (tierChosen || !providers) return;
    for (let t = models.length - 1; t >= 0; t--) {
      if ((minersOf(providers, t) ?? 0) > 0) { setTier(t); return; }
    }
  }, [providers, tierChosen, models]);

  // ── Answers ────────────────────────────────────────────────────────────────

  const patchMessage = useCallback((id: string, patch: Partial<ChatMessage>) => {
    setConversations((all) =>
      all.map((c) =>
        c.messages.some((m) => m.id === id)
          ? { ...c, updatedAt: Date.now(), messages: c.messages.map((m) => (m.id === id ? { ...m, ...patch } : m)) }
          : c
      )
    );
  }, []);

  useEffect(() => {
    if (!walletKey || !hasPending) return;
    const privateKeyHex = walletKey.privateKeyHex;
    const tick = async () => {
      setNowMs(Date.now());
      const pending = conversationsRef.current.flatMap((c) => c.messages).filter((m) => m.status === "pending");
      for (const message of pending) {
        const result = await api.inferenceResult(message.id).catch(() => null);
        const responses = result?.sealed_responses ?? [];
        if (responses.length > 0) {
          const secret = deriveRequestSecret(privateKeyHex, hexToBytes(message.seedHex));
          let unreadable: string | null = null;
          const opened: { text: string; responder: string; choice?: number }[] = [];
          for (const response of responses) {
            try {
              const body = hexToBytes(response.body);
              let text: string;
              let choice: number | undefined;
              if (message.decision) {
                const decoded = decodeDecisionAnswer(openResponseBytes(secret, message.id, response.responder_pubkey, body));
                const formatted = decoded && formatDecision(message.decision.kind, message.decision.options, decoded);
                if (!formatted) { unreadable = "a decision answer that does not match the request"; continue; }
                text = formatted;
                choice = decoded.scores.indexOf(Math.max(...decoded.scores));
              } else {
                text = await openResponseText(secret, message.id, response.responder_pubkey, body);
              }
              opened.push({ text, responder: response.responder_pubkey, choice });
            } catch {
              // A miner that could not open the request says so in a body that is not an envelope.
              unreadable = new TextDecoder().decode(hexToBytes(response.body)).slice(0, 300);
            }
          }
          if (opened.length > 0) {
            const firstAt = firstAnswerAt.current.get(message.id) ?? Date.now();
            firstAnswerAt.current.set(message.id, firstAt);
            if (opened.length < message.recipients && Date.now() - firstAt < MAJORITY_WAIT_MS) continue;
            const best = majorityAnswer(opened);
            patchMessage(message.id, {
              status: "answered",
              answer: best.text,
              responder: best.responder,
              answeredAt: firstAt,
              answersOpened: opened.length,
              answersAgreeing: best.count,
            });
            firstAnswerAt.current.delete(message.id);
            continue;
          }
          if (Date.now() - message.sentAt > PENDING_TIMEOUT_MS) {
            patchMessage(message.id, { status: "failed", error: `No answer could be opened. A miner replied: ${unreadable ?? "?"}` });
          }
        } else if (Date.now() - message.sentAt > PENDING_TIMEOUT_MS) {
          patchMessage(message.id, { status: "failed", error: "No miner answered in time." });
        }
      }
    };
    tick();
    const id = setInterval(tick, POLL_MS);
    return () => clearInterval(id);
  }, [walletKey, hasPending, patchMessage]);

  // Ignition: gives the key of each pending request to the miners drawn for it.
  useEffect(() => {
    if (!walletKey || !awaitsKey) return;
    const privateKeyHex = walletKey.privateKeyHex;
    let busy = false;
    const tick = async () => {
      if (busy) return;
      busy = true;
      const pending = conversationsRef.current.flatMap((c) => c.messages).filter((m) => m.status === "pending" && m.keyless);
      for (const message of pending) {
        try {
          const key = await api.requestKey(message.id);
          // A draw this recent can still change with the chain.
          if (key.awaited_round === 0 || key.virtual_daa_score < key.deadline_daa - KEY_WINDOW_DAA + KEY_DEPTH_DAA) continue;
          const draw = `${message.id}:${key.awaited_round}:${[...key.awaited_escrows].sort().join()}`;
          if (Date.now() - (keySentAt.current.get(draw) ?? 0) < KEY_RESEND_MS) continue;
          const secret = deriveRequestSecret(privateKeyHex, hexToBytes(message.seedHex));
          const payload = releaseKeyPayloadHex(secret, message.id, key.awaited_round, key.awaited_escrows);
          await api.broadcast(buildRequestPartTx(payload, SUBNETWORK_ID_AI_REQUEST_PART));
          keySentAt.current.set(draw, Date.now());
          if (message.keyRound !== key.awaited_round) patchMessage(message.id, { keyRound: key.awaited_round });
        } catch { /* asked again at the next tick */ }
      }
      busy = false;
    };
    tick();
    const id = setInterval(tick, KEY_POLL_MS);
    return () => clearInterval(id);
  }, [walletKey, awaitsKey, patchMessage]);

  const messageCount = active?.messages.length ?? 0;
  const lastStatus = active?.messages[messageCount - 1]?.status;
  useEffect(() => {
    threadEnd.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messageCount, lastStatus]);

  // ── Sending ────────────────────────────────────────────────────────────────

  const flat = daa >= FLAT_PRICE_ACTIVATION_DAA;
  const h19 = isH19Active(daa);
  const decision = model.decision;
  const maxTokens = decision ? 0 : tokenMode === "auto" ? estimateMaxTokens(draft) : tokenMode;
  const parsedOptions = parseOptions(decisionKind, decisionOptions);
  // The encoder refuses an empty list: options still to be typed count as one blank.
  // Size of a text prompt as `send` builds it, with the facts and web blocks at their largest.
  const textQuote = (override?: Override) => {
    const question = (override?.question ?? stripWebPrefix(draft)).trim();
    const retryWeb = !!override?.retryWeb;
    const continuing = !!override && !retryWeb;
    const history = historyOf(active?.messages ?? [], retryWeb);
    const web = retryWeb || (!override && plansWeb(draft, webMode));
    const attached =
      (!continuing && isKeryxQuestion(question, history[history.length - 1]) ? FACTS_BUDGET_BYTES : 0) + (web ? WEB_BUDGET_BYTES : 0);
    const frame = dateLineOf(new Date()) + guidanceFor(false) + replyTailOf(question);
    const budget = promptBudgetFor(model, true) - attached - byteLength(frame);
    const text = frame + composePrompt(history, question, budget, continuing).prompt;
    return { bytes: byteLength(text) + attached, tokens: tokenEstimate(text) + Math.ceil(attached / ATTACHED_BYTES_PER_TOKEN) };
  };
  const pricedOptions = parsedOptions.length > 0 ? parsedOptions.slice(0, MAX_DECISION_OPTIONS) : [{ key: "", description: "" }];
  const costFor = (tokens: number, override?: Override) => {
    if (!h19) return rewardFor(model, tokens, flat) + MIN_PRIORITY_FEE_SOMPI;
    // A decision generates no tokens: it pays for its prompt alone, as `send` prices it.
    const request = decision
      ? { kind: decisionKind, state: decisionState.trim(), instructions: draft.trim(), options: pricedOptions }
      : null;
    const answer = request ? 0 : flat ? capTokensFor(true) : tokens;
    const text = request ? null : textQuote(override);
    const size = request ? encodeDecisionRequest(request).length : text!.bytes;
    const estimate = request ? decisionTokenEstimate(request, tier) : text!.tokens;
    const { reward, fee } = requestPriceH19(model, size, announcedTokens(model, estimate, answer), answer, krxRate ?? KRX_RATE_INITIAL, isIgnitionActive(daa));
    return reward + fee;
  };
  const costRef = useRef(costFor);
  costRef.current = costFor;
  const optionsReady = !decision || decisionKind === "yesno" || parsedOptions.length >= 2;
  const cost = useMemo(() => costFor(maxTokens), [draft, model, active, daa, krxRate, webMode, maxTokens, decisionKind, decisionState, decisionOptions]);
  const miners = minersOf(providers, tier);
  const gateOpen = daa >= PRIVATE_INFERENCE_ACTIVATION_DAA;
  const paused = !!H15_PAUSE && daa >= H15_PAUSE[0] && daa < H15_PAUSE[1];
  const hasFunds = balance === null || balance > cost;
  const canSend = !!walletKey && draft.trim().length > 0 && !sending && gateOpen && !paused && (miners ?? 0) > 0 && hasFunds && optionsReady && (!h19 || krxRate !== null);

  // `override` sends a fixed question with a fixed cap instead of the draft: the Continue button,
  // or with `retryWeb` the last question again with a web search, its answer left out of the context.
  const send = useCallback(async (override?: Override) => {
    if (!walletKey) return;
    const question = (override?.question ?? (decision ? draft : stripWebPrefix(draft))).trim();
    const tokens = override?.maxTokens ?? maxTokens;
    const shownCost = costRef.current(tokens, override);
    const tier = model.tier;
    const decisionInfo = decision && !override ? { kind: decisionKind, options: parseOptions(decisionKind, decisionOptions) } : undefined;
    if (!question) return;
    const guarded = decisionInfo
      ? [question, decisionState, ...decisionInfo.options.flatMap((o) => [o.key, o.description])].join("\n")
      : question;
    const earlier = (conversationsRef.current.find((c) => c.id === activeId)?.messages ?? []).slice(-3).map((m) => m.question);
    if (isBlockedMinorSexual(guarded, earlier)) {
      setError(BLOCKED_MINOR_MESSAGE);
      return;
    }
    setSending(true);
    setError(null);
    try {
      const [info, firstLive] = await Promise.all([api.info(), api.aiProviders()]);
      if (isIgnitionActive(info.last_daa_score)) setPublishedGrids(await api.rewardGrids());
      const serving = lineupAt(info.last_daa_score)[tier];
      if (serving?.id !== model.id || serving.usdPerKtok !== model.usdPerKtok) {
        setDaa(info.last_daa_score);
        throw new Error("The model of this tier has just changed. Check your choice and send again. Nothing has been sent.");
      }
      const sendH19 = isH19Active(info.last_daa_score);
      const keyless = isIgnitionActive(info.last_daa_score);
      const network = sendH19 ? await api.krxRate() : null;
      if (network && !network.active) throw new Error("The network has no KRX rate yet. Try again in a moment. Nothing has been sent.");
      const priceAtRate = (promptBytes: number, promptTokens: number, answerTokens: number) =>
        requestPriceH19(model, promptBytes, promptTokens, answerTokens, network!.rate, keyless);
      // From H19 the price follows the prompt tokens: the inputs are chosen for those of a
      // decision, or the largest text prompt, and the price is set once the prompt is built.
      const decisionRequest = decisionInfo
        ? { kind: decisionInfo.kind, state: decisionState.trim(), instructions: question, options: decisionInfo.options }
        : null;
      const decisionBytes = decisionRequest ? encodeDecisionRequest(decisionRequest) : null;
      const decisionTokens = decisionRequest ? announcedTokens(model, decisionTokenEstimate(decisionRequest, tier), 0) : 0;
      const fundsFor = !sendH19
        ? { reward: rewardFor(model, tokens, flat), fee: MIN_PRIORITY_FEE_SOMPI }
        : decisionBytes
          ? priceAtRate(decisionBytes.length, decisionTokens, 0)
          : priceAtRate(promptBudgetFor(model, true), announcedTokens(model, contextFor(model, true), 0), flat ? capTokensFor(true) : tokens);
      // The cohort read can come back empty for a moment; ask again before giving up.
      let live = firstLive;
      for (let attempt = 0; attempt < 2 && !live.cohort.some((p) => p.tier === tier); attempt++) {
        await new Promise((r) => setTimeout(r, 1_000));
        live = await api.aiProviders();
      }
      setProviders(live);
      const affords = (total: number, { reward, fee }: typeof fundsFor) => inferenceChangeFits(total - reward - fee, reward, sendH19);
      const totalOf = (list: UtxoEntry[]) => list.reduce((sum, u) => sum + u.amount_sompi, 0);
      const select = (utxos: UtxoEntry[], funds: typeof fundsFor) => selectInferenceUtxos(utxos, funds.fee, funds.reward, info.last_daa_score, sendH19);
      const checkFunds = (total: number, funds: typeof fundsFor) => {
        if (affords(total, funds)) return;
        throw new Error(
          `Not enough spendable KRX: this message costs ${sompiToKrx(funds.reward + funds.fee)} KRX plus a little change ` +
            `(${sompiToKrx(total)} KRX spendable right now; mined coins mature after 1,000 DAA). Nothing has been sent.`
        );
      };
      const shownFee = sendH19 && !keyless ? Math.ceil(shownCost / 10) : fundsFor.fee;
      const shown = { reward: shownCost - shownFee, fee: shownFee };
      const readUtxos = async () => {
        try {
          return await spendableUtxos(
            walletKey.address, undefined, (list) => affords(totalOf(select(list, shown)), shown), () => setAwaitingChange(true)
          );
        } finally {
          setAwaitingChange(false);
        }
      };
      let utxos = await readUtxos();
      let inputs = select(utxos, fundsFor);
      if (!affords(totalOf(inputs), fundsFor)) {
        inputs = select(utxos, shown);
        checkFunds(totalOf(inputs), shown);
      }

      const keysOf = (list: AiProviders["cohort"]) => list.filter((p) => p.tier === tier).map((p) => p.escrow_pubkey);
      // The first input seeds the target cohort, so the inputs are fixed before sealing.
      const target = (providers: AiProviders) => {
        const seed = cohortSeed(inputs[0].transaction_id, inputs[0].index);
        let cohort = keysOf(providers.cohort);
        let windowKeys = keysOf(providers.window);
        if (cohort.length > 0) {
          lastCohort.current.set(tier, { cohort, window: windowKeys, at: Date.now() });
        } else {
          const remembered = lastCohort.current.get(tier);
          if (remembered && Date.now() - remembered.at < COHORT_MEMORY_MS) {
            cohort = remembered.cohort;
            windowKeys = remembered.window;
          }
        }
        if (cohort.length === 0) {
          throw new Error(`No miner is serving ${model.model} right now. Nothing has been sent.`);
        }
        const recipients = sealRecipients(seed, cohort, windowKeys);
        const payloadRoom = maxRequestPayloadLen(inputs.length, sendH19);
        const room = keyless ? maxKeylessPromptLen(payloadRoom) : maxPrivatePromptLen(recipients.length, payloadRoom, sendH19);
        const named = keyless ? namedMiners(seed, providers.cohort.filter((p) => p.tier === tier)) : null;
        return { seed, recipients, room, named };
      };
      let sealTo = target(live);
      const { room } = sealTo;
      // A decision carries its encoded request alone: no history, no facts, no web.
      const decisionPrompt = async (): Promise<BuiltPrompt> => {
        let bytes = decisionBytes!;
        if (sendH19 && bytes.length > room) {
          const packed = await compressBytes(bytes);
          if (packed.length < bytes.length) bytes = packed;
        }
        const fits = Math.max(room, sendH19 ? splitRoomFor(model) : 0);
        if (bytes.length > fits) throw new Error(`This decision is too long: ${bytes.length} bytes, about ${fits} fit. Nothing has been sent.`);
        return { encoded: bytes, promptTokens: decisionTokens, used: 0, factsBlock: "", sources: undefined, tokens: 0 };
      };
      const textPrompt = async (): Promise<BuiltPrompt> => {
        const contextRoom = promptBudgetFor(model, sendH19) - 1_024;
        if (byteLength(question) > contextRoom) {
          throw new Error(
            `This message is too long for ${model.model}: ${byteLength(question)} bytes, about ${contextRoom} fit in its context. Nothing has been sent.`
          );
        }
        if (byteLength(question) > room && (await compressPrompt(question)).length > room) {
          throw new Error(`This message is too long: ${byteLength(question)} bytes, too large even compressed. Nothing has been sent.`);
        }
        const thread = conversationsRef.current.find((c) => c.id === activeId)?.messages ?? [];
        const retryWeb = !!override?.retryWeb;
        const continuing = !!override && !retryWeb;
        const history = historyOf(thread, retryWeb);
        // Facts about Keryx ride along silently when the question, or the last exchange, is about it.
        const withFacts = !continuing && isKeryxQuestion(question, history[history.length - 1]);
        let factsBlock = "";
        let promptBudget = promptBudgetFor(model, sendH19);
        if (withFacts) {
          const liveFacts = await fetchLiveFacts(question, live, info);
          factsBlock = buildKeryxContext(question, liveFacts, Math.min(FACTS_BUDGET_BYTES, promptBudget - byteLength(question) - 256));
          promptBudget -= byteLength(factsBlock);
        }
        // Auto mode searches every message but small talk, writing tasks, calculations and pasted
        // material; the search query leaves the browser in clear through the relay, the request stays sealed.
        let webBlock = "";
        let sources: ChatMessage["sources"];
        const asked = retryWeb ? question : draft;
        const previous = (retryWeb ? thread.slice(0, -1) : thread).filter((m) => !m.decision).slice(-1)[0];
        const withWeb = retryWeb || (!override && plansWeb(draft, webMode));
        if (withWeb) {
          const webCap = Math.min(WEB_BUDGET_BYTES, promptBudget - byteLength(question) - 256);
          if (webCap >= WEB_MIN_BYTES) {
            setSearching(true);
            try {
              const found = await searchWeb(asked, webEndpoint, previous?.question);
              const built = buildWebContext(found, webCap);
              webBlock = built.block;
              if (built.sources.length > 0) sources = built.sources;
            } catch (e) {
              // The answer still goes out without the web; the user sees why.
              setError(`Web search skipped: ${e instanceof Error ? e.message : String(e)}`);
            } finally {
              setSearching(false);
            }
            promptBudget -= byteLength(webBlock);
          }
        }
        const dateLine = dateLineOf(new Date());
        const guidance = guidanceFor(!!webBlock);
        const tail = replyTailOf(question);
        promptBudget -= byteLength(dateLine) + byteLength(guidance) + byteLength(tail);
        const head = dateLine + factsBlock + webBlock + guidance;
        let composed = composePrompt(history, question, promptBudget, continuing);
        let prompt = head + composed.prompt + tail;
        // Past the payload room the prompt goes compressed; still too large, older exchanges give way.
        let encoded: string | Uint8Array = prompt;
        while (byteLength(prompt) > room) {
          encoded = await compressPrompt(prompt);
          if (encoded.length <= room) break;
          if (composed.used === 0) throw new Error("This message and its context are too large even compressed. Nothing has been sent.");
          promptBudget = Math.floor(byteLength(composed.prompt) * Math.min(0.9, room / encoded.length));
          composed = composePrompt(history, question, promptBudget, continuing);
          prompt = head + composed.prompt + tail;
          encoded = prompt;
        }
        const answer = flat ? flatCapFor(model, sendH19, byteLength(prompt)) : tokens;
        return {
          encoded, promptTokens: announcedTokens(model, tokenEstimate(prompt), answer), used: composed.used, factsBlock, sources,
          tokens: answer,
        };
      };
      const { encoded, promptTokens, used, factsBlock, sources, tokens: sentTokens } = decisionInfo ? await decisionPrompt() : await textPrompt();
      const encodedBytes = typeof encoded === "string" ? byteLength(encoded) : encoded.length;
      const { reward: requestReward, fee: requestFee } = sendH19
        ? priceAtRate(encodedBytes, promptTokens, sentTokens)
        : { reward: rewardFor(model, tokens, flat), fee: MIN_PRIORITY_FEE_SOMPI };
      const requestCost = requestReward + requestFee;
      checkFunds(totalOf(inputs), { reward: requestReward, fee: requestFee });
      if (
        requestCost > shownCost &&
        !window.confirm(`This message costs ${sompiToKrx(requestCost)} KRX, more than the ${sompiToKrx(shownCost)} KRX shown. Send it?`)
      ) {
        throw new Error("Nothing has been sent.");
      }

      let txId: string;
      let parts: Uint8Array[] = [];
      let named = false;
      for (let attempt = 1; ; attempt++) {
        const sealArgs: SealRequestArgs = {
          modelIdHex: model.id,
          maxTokens: sentTokens,
          inferenceRewardSompi: requestReward,
          priorityFeeSompi: requestFee,
          prompt: encoded,
          recipientsHex: sealTo.recipients,
          secret: deriveRequestSecret(walletKey.privateKeyHex, sealTo.seed),
          schedule: info.last_daa_score >= KEY_SCHEDULE_2_DAA ? 2 : 1,
          promptTokens: sendH19 ? promptTokens : undefined,
        };
        const sealed = keyless
          ? sealRequestKeyless({ ...sealArgs, promptTokens, seed: sealTo.seed, maxInline: sealTo.room, namedHex: sealTo.named!.escrowsHex })
          : sendH19 && encodedBytes > sealTo.room
            ? { ...sealRequestInParts({ ...sealArgs, promptTokens }), named: false }
            : { payloadHex: sealRequest(sealArgs), parts: [], named: false };
        parts = sealed.parts;
        named = sealed.named;
        const built = buildInferenceTx(
          utxos, walletKey.address, requestFee, walletKey.privateKeyHex, info.last_daa_score,
          sealed.payloadHex, SUBNETWORK_ID_AI_REQUEST, { pubkeyHex: "", amountSompi: requestReward, vault: true, freeVault: sendH19 }, inputs
        );
        try {
          txId = await broadcastSpend(walletKey.address, built.tx);
          break;
        } catch (e) {
          const coinUsed = conflictingOutpoint(e) !== null;
          if (attempt >= SEAL_ATTEMPTS || !(coinUsed || isCohortChange(e))) throw e;
          if (coinUsed) {
            utxos = await readUtxos();
            const paid = { reward: requestReward, fee: requestFee };
            inputs = select(utxos, paid);
            checkFunds(totalOf(inputs), paid);
          } else {
            await new Promise((r) => setTimeout(r, 1_000));
          }
          live = await api.aiProviders();
          setProviders(live);
          sealTo = target(live);
        }
      }
      const message: ChatMessage = {
        id: txId, question, model: model.name, maxTokens: sentTokens, costSompi: requestCost, sentAt: Date.now(),
        seedHex: bytesToHex(sealTo.seed), recipients: named ? sealTo.named!.identities.length : keyless ? Math.min(DRAWN_MINERS, minersOf(live, tier) || 1) : sealTo.recipients.length,
        keyless: keyless || undefined, keyRound: named ? 1 : undefined, contextUsed: used, status: "pending",
        factsBytes: byteLength(factsBlock) || undefined,
        sources,
        decision: decisionInfo,
      };
      const now = Date.now();
      const conversationId = activeId ?? newId();
      setConversations((all) =>
        all.some((c) => c.id === conversationId)
          ? all.map((c) => (c.id === conversationId ? { ...c, updatedAt: now, messages: [...c.messages, message] } : c))
          : [{ id: conversationId, title: titleOf(question), createdAt: now, updatedAt: now, messages: [message] }, ...all]
      );
      setActiveId(conversationId);
      if (!override) setDraft("");
      setNowMs(now);
      setBalance((b) => (b === null ? b : b - requestCost));
      // A request missing a part is cancelled after about a minute and its reward burned.
      sending: for (const [index, data] of parts.entries()) {
        const partTx = buildRequestPartTx(requestPartPayloadHex(txId, index, data), SUBNETWORK_ID_AI_REQUEST_PART);
        for (let attempt = 1; ; attempt++) {
          try {
            await api.broadcast(partTx);
            break;
          } catch (e) {
            if (attempt >= PART_ATTEMPTS) {
              patchMessage(message.id, {
                status: "failed",
                error:
                  `Part ${index + 1} of ${parts.length} of this request was refused: ${e instanceof Error ? e.message : String(e)}. ` +
                  "Without it the network cancels the request within a minute.",
              });
              break sending;
            }
            await new Promise((r) => setTimeout(r, 1_000));
          }
        }
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
    setSending(false);
  }, [walletKey, draft, model, decision, decisionKind, decisionOptions, decisionState, maxTokens, activeId, flat, webMode, webEndpoint]);

  const removeConversation = (id: string) => {
    setConversations((all) => all.filter((c) => c.id !== id));
    if (activeId === id) setActiveId(null);
  };

  // ── Render ─────────────────────────────────────────────────────────────────

  if (!walletKey) {
    return (
      <div className="kx-app">
        <WalletUnlock />
      </div>
    );
  }

  const sorted = [...conversations].sort((a, b) => b.updatedAt - a.updatedAt);

  return (
    <div className={`kx-app kx-chatbox flex w-full ${v6.chat}`}>
      {/* ── Conversations ─────────────────────────────────────────────────── */}
      <aside
        className={`${sidebarOpen ? "flex" : "hidden"} md:flex flex-col w-64 shrink-0 border-r ${v6.side}`}
      >
        <div className="p-3 border-b flex flex-col gap-1.5 text-xs" style={{ borderColor: "var(--mx-border)", color: "var(--mx-dim)" }}>
          <div className="flex items-center justify-between">
            <b style={{ color: "var(--mx-bright)" }}>{wallets.find((w) => w.address === walletKey.address)?.name}</b>
            <span style={{ color: hasFunds ? "var(--mx-mid)" : "var(--mx-error)" }}>
              {balance !== null ? `${sompiToKrx(balance)} KRX` : "…"}
            </span>
          </div>
          <span style={{ wordBreak: "break-all" }}>{walletKey.address}</span>
          <button
            onClick={lock}
            disabled={sending}
            className={`${v6.btn} ${v6.small} w-full`}
            title="Locks this wallet, then lets you pick another"
          >
            Switch wallet
          </button>
        </div>
        <div className="p-3">
          <button
            onClick={() => { setActiveId(null); setError(null); setSidebarOpen(false); }}
            className={`${v6.btn} ${v6.small} w-full`}
          >
            New chat
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-2 flex flex-col gap-0.5">
          {sorted.length === 0 && (
            <div className="px-2 py-4 text-xs" style={{ color: "var(--mx-dim)" }}>No conversation yet.</div>
          )}
          {sorted.map((c) => (
            <div
              key={c.id}
              className="group flex items-center rounded-lg"
              style={{ background: c.id === activeId ? "var(--mx-surface)" : "transparent" }}
            >
              <button
                onClick={() => { setActiveId(c.id); setError(null); setSidebarOpen(false); }}
                className="flex-1 min-w-0 text-left px-2 py-2 text-xs truncate"
                style={{ color: c.id === activeId ? "var(--mx-bright)" : "var(--mx-text)" }}
                title={c.title}
              >
                {c.title}
              </button>
              <button
                onClick={() => removeConversation(c.id)}
                className="px-2 text-xs opacity-0 group-hover:opacity-70 hover:!opacity-100"
                style={{ color: "var(--mx-dim)" }}
                aria-label={`Delete conversation ${c.title}`}
                title="Delete from this browser"
              >
                ✕
              </button>
            </div>
          ))}
        </div>
        <div className="p-3 border-t flex flex-col gap-1.5 text-xs" style={{ borderColor: "var(--mx-border)", color: "var(--mx-dim)" }}>
          <span style={{ color: "var(--mx-mid)" }}>Sealed end to end</span>
          <span>History is kept in this browser only.</span>
        </div>
      </aside>

      {/* ── Thread ────────────────────────────────────────────────────────── */}
      <section className="flex-1 min-w-0 flex flex-col">
        <header className="flex flex-wrap items-center gap-x-5 gap-y-2 px-5 py-3 border-b text-xs" style={{ borderColor: "var(--mx-border)" }}>
          <button className="md:hidden" onClick={() => setSidebarOpen((o) => !o)} aria-label="Conversations" style={{ color: "var(--mx-mid)" }}>
            ☰
          </button>
          <label className="flex items-center gap-2" style={{ color: "var(--mx-dim)" }}>
            Model
            <select
              value={model.tier}
              onChange={(e) => {
                const t = Number(e.target.value);
                setTier(t);
                setTierChosen(true);
                chosenModel.current = models[t].name;
                saveChosenModel(models[t].name);
              }}
              className={v6.select}
            >
              {models.map((m, t) => {
                const n = minersOf(providers, t);
                return (
                  <option key={m.name} value={t}>
                    {m.model}{m.decision ? " (decisions)" : ""} · {n === null ? "…" : n === 0 ? "no miner" : `${n} miner${n > 1 ? "s" : ""}`}
                  </option>
                );
              })}
            </select>
          </label>
          {!flat && <label className="flex items-center gap-2" style={{ color: "var(--mx-dim)" }}>
            Max tokens
            <select
              value={tokenMode}
              onChange={(e) => setTokenMode(e.target.value === "auto" ? "auto" : Number(e.target.value))}
              className={v6.select}
            >
              <option value="auto">Auto · {estimateMaxTokens(draft)}</option>
              {MAX_TOKENS_CHOICES.map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>}
          <span className="ml-auto" style={{ color: "var(--mx-dim)" }}>
            {h19 && !decision ? "up to " : ""}<span style={{ color: "var(--mx-mid)" }}>{sompiToKrx(cost)} KRX</span> per message
          </span>
        </header>

        <div className="flex-1 overflow-y-auto">
          <div className="max-w-3xl mx-auto px-4 py-6 flex flex-col gap-5">
            {!active && (
              <div className={v6.empty}>
                <h2>Ask Keryx</h2>
                <div>Your message is sealed to the miners of {model.model}. Only you can read the answer.</div>
                {decision && (
                  <div>{model.model} answers decisions: write the question, pick the kind of answer and list the options. It returns how likely each option is, not a text.</div>
                )}
              </div>
            )}
            {active?.messages.map((m) => (
              <div key={m.id} className="flex flex-col gap-2">
                <div
                  className={v6.bubble}
                >
                  {m.question}
                  {m.decision && m.decision.kind !== "yesno" && (
                    <ul className="mt-1 text-xs list-disc pl-4" style={{ color: "var(--mx-dim)" }}>
                      {m.decision.options.map((o) => (
                        <li key={o.key}>{o.description ? `${o.key}: ${o.description}` : o.key}</li>
                      ))}
                    </ul>
                  )}
                </div>
                {m.status === "answered" && (
                  <div className="max-w-full flex flex-col gap-1.5">
                    <div className={v6.answer}>
                      <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents as never}>{normalizeTicker(m.answer ?? "")}</ReactMarkdown>
                    </div>
                    <div className="text-[11px]" style={{ color: "var(--mx-dim)" }}>
                      {modelLabel(m.model)} · {sompiToKrx(m.costSompi)} KRX
                      {m.answeredAt ? ` · answered in ${elapsed(m.answeredAt - m.sentAt)}` : ""}
                      {m.answersOpened && m.answersOpened > 1 ? ` · ${m.answersAgreeing} / ${m.answersOpened} miners agree` : ""}
                      {m.contextUsed > 0 ? ` · ${m.contextUsed} earlier exchange${m.contextUsed > 1 ? "s" : ""} as context` : ""}
                      {" · "}
                      <a href={`../detail/?tx=${m.id}`} className="hover:underline">request {m.id.slice(0, 10)}…</a>
                    </div>
                    {m.sources && m.sources.length > 0 && (
                      <ol className="text-[11px] flex flex-col gap-0.5" style={{ color: "var(--mx-dim)" }}>
                        {m.sources.map((src, i) => (
                          <li key={src.url} className="truncate">
                            [{i + 1}]{" "}
                            <a href={src.url} target="_blank" rel="noopener noreferrer" className="hover:underline" title={src.url}>
                              {src.title}
                            </a>
                          </li>
                        ))}
                      </ol>
                    )}
                    {m.id === active.messages[active.messages.length - 1].id && looksTruncated(m) && (() => {
                      const tokens = flat ? capTokensFor(h19) : Math.min(AUTO_LONG_TOKENS, Math.max(AUTO_MEDIUM_TOKENS, m.maxTokens * 2));
                      const ready = !sending && gateOpen && (miners ?? 0) > 0;
                      return (
                        <button
                          onClick={() => send({ question: CONTINUE_PROMPT, maxTokens: tokens })}
                          disabled={!ready}
                          className={`${v6.btn} ${v6.small} self-start mt-1`}
                          title="The answer looks cut at its token cap. This sends a follow-up with the conversation as context."
                        >
                          Continue ↓ · {sompiToKrx(costFor(tokens, { question: CONTINUE_PROMPT, maxTokens: tokens }))} KRX
                        </button>
                      );
                    })()}
                    {m.id === active.messages[active.messages.length - 1].id && !m.decision && !m.sources?.length &&
                      admitsNoKnowledge(m.answer ?? "") && (() => {
                      const ready = !sending && gateOpen && (miners ?? 0) > 0;
                      return (
                        <button
                          onClick={() => send({ question: m.question, maxTokens: m.maxTokens, retryWeb: true })}
                          disabled={!ready}
                          className={`${v6.btn} ${v6.small} self-start mt-1`}
                          title="The answer says the model lacks current information. This asks the same question again with web results attached."
                        >
                          Search the web and ask again · {sompiToKrx(costFor(m.maxTokens, { question: m.question, maxTokens: m.maxTokens, retryWeb: true }))} KRX
                        </button>
                      );
                    })()}
                  </div>
                )}
                {m.status === "pending" && (
                  <div className="text-xs animate-pulse" style={{ color: "var(--mx-mid)" }}>
                    {m.keyless && !m.keyRound
                      ? `Sealed · keep this page open: the key goes to the miners of ${modelLabel(m.model)} once they are drawn`
                      : `${m.keyless ? "Key sent" : "Sealed"} to ${m.recipients} miner${m.recipients > 1 ? "s" : ""} of ${modelLabel(m.model)}`}
                    {m.sources ? ` · ${m.sources.length} web source${m.sources.length > 1 ? "s" : ""} attached` : ""} · waiting for the answer…{" "}
                    {nowMs > m.sentAt ? elapsed(nowMs - m.sentAt) : ""}
                  </div>
                )}
                {m.status === "failed" && (
                  <div className="text-xs" style={{ color: "var(--mx-error)" }}>
                    {m.error ?? "No answer."}{" "}
                    <a href={`../detail/?tx=${m.id}`} className="underline">request {m.id.slice(0, 10)}…</a>
                  </div>
                )}
              </div>
            ))}
            <div ref={threadEnd} />
          </div>
        </div>

        <div className="border-t px-4 py-3" style={{ borderColor: "var(--mx-border)" }}>
          <div className="max-w-3xl mx-auto flex flex-col gap-2">
            {!gateOpen && daa > 0 && (
              <div className="text-xs" style={{ color: "#ffb866" }}>
                Encrypted inference activates at DAA {PRIVATE_INFERENCE_ACTIVATION_DAA.toLocaleString("en-US")} (now {daa.toLocaleString("en-US")}).
              </div>
            )}
            {paused && H15_PAUSE && (
              <div className="text-xs" style={{ color: "#ffb866" }}>
                Requests are paused for the H15 network upgrade until DAA {H15_PAUSE[1].toLocaleString("en-US")} (now {daa.toLocaleString("en-US")}, about {Math.ceil((H15_PAUSE[1] - daa) / 600)} min).
              </div>
            )}
            {miners === 0 && (
              <div className="text-xs" style={{ color: "var(--mx-error)" }}>
                No miner is serving {model.model} right now. Pick another model or try again in a moment.
              </div>
            )}
            {!hasFunds && (
              <div className="text-xs" style={{ color: "var(--mx-error)" }}>
                Balance too low: this message costs {h19 && !decision ? "up to " : ""}{sompiToKrx(cost)} KRX.
              </div>
            )}
            {error && <div className="text-xs break-words" style={{ color: "var(--mx-error)" }}>{error}</div>}
            {decision && (
              <div className="flex flex-col gap-2 text-xs" style={{ color: "var(--mx-dim)" }}>
                <div className="flex flex-wrap items-center gap-2">
                  Answer
                  {([["yesno", "yes / no"], ["choice", "one of several options"], ["score", "a score on a scale"]] as [DecisionKind, string][]).map(([k, label]) => (
                    <button
                      key={k}
                      onClick={() => setDecisionKind(k)}
                      className={`${v6.chip} ${decisionKind === k ? v6.chipOn : ""}`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <textarea
                  value={decisionState}
                  onChange={(e) => setDecisionState(e.target.value)}
                  rows={2}
                  placeholder="Context the decision is based on (optional): data, situation, constraints…"
                  className={`${v6.input} resize-y`}
                />
                {decisionKind !== "yesno" && (
                  <textarea
                    value={decisionOptions}
                    onChange={(e) => setDecisionOptions(e.target.value)}
                    rows={3}
                    placeholder={
                      decisionKind === "choice"
                        ? "One option per line, optionally \"key: description\" (at least 2)"
                        : "One level per line, lowest first (at least 2)"
                    }
                    className={`${v6.input} resize-y`}
                  />
                )}
              </div>
            )}
            <div className="flex items-end gap-2">
              <textarea
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    if (canSend) send();
                  }
                }}
                rows={Math.min(8, Math.max(1, draft.split("\n").length))}
                placeholder={decision ? `Decision question for ${model.model}…` : `Message ${model.model}…`}
                className={`${v6.input} flex-1 resize-none`}
              />
              <button
                onClick={() => send()}
                disabled={!canSend}
                className={`${v6.btn} ${v6.primary} ${v6.send}`}
                aria-label="Send"
              >
                {sending ? "…" : "↑"}
              </button>
            </div>
            <div className="text-[11px] flex flex-wrap items-center gap-x-3 gap-y-1" style={{ color: "var(--mx-dim)" }}>
              <span>Enter to send · Shift+Enter for a new line · each message is an on-chain transaction</span>
              <span>
                web search:{" "}
                {(["auto", "on", "off"] as WebMode[]).map((mode) => (
                  <button
                    key={mode}
                    onClick={() => { setWebMode(mode); saveWebMode(mode); }}
                    className="px-1 hover:underline"
                    style={{ color: webMode === mode ? "var(--mx-bright)" : "var(--mx-dim)", fontWeight: webMode === mode ? 700 : 400 }}
                    title={
                      mode === "auto"
                        ? "Searches the web for every message except small talk, writing and translation tasks, calculations and pasted code or text."
                        : mode === "on"
                          ? "Searches the web for every message."
                          : "Never searches the web."
                    }
                  >
                    {mode}
                  </button>
                ))}
                <button onClick={() => setWebSettingsOpen((v) => !v)} className="px-1 hover:underline" title="Which relay runs the search">⚙</button>
                {searching ? <span className="animate-pulse"> searching…</span> : null}
              </span>
              {awaitingChange && <span className="animate-pulse">waiting for the change of your last transaction…</span>}
            </div>
            {webSettingsOpen && (
              <div className="text-[11px] flex flex-col gap-1" style={{ color: "var(--mx-dim)" }}>
                <span>
                  The search query (not your message) is sent in clear to this relay, which asks a search engine and returns titles,
                  links and snippets. Point it at your own SearXNG-style relay to keep queries at home.
                </span>
                <input
                  value={webEndpoint}
                  onChange={(e) => setWebEndpoint(e.target.value)}
                  onBlur={() => { saveWebEndpoint(webEndpoint); setWebEndpoint(loadWebEndpoint()); }}
                  placeholder={DEFAULT_WEB_ENDPOINT}
                  className={v6.input}
                  style={{ maxWidth: 420 }}
                />
              </div>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}

createRoot(document.getElementById("chat-app")!).render(
  <WalletProvider>
    <Chat />
  </WalletProvider>,
);
