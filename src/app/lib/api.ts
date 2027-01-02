import type { PublishedGrids } from "@/lib/lineup";

const API = process.env.NEXT_PUBLIC_API_URL ?? "http://127.0.0.1:8080";

export interface NetworkInfo {
  network: string;
  last_daa_score: number;
  total_blocks: number;
  total_txs: number;
  hashrate_hps: number;
  total_supply_krx: number;
  /** Total supply minus burned coins. */
  circulating_supply_krx: number;
  block_reward_krx: number;
  max_supply_krx: number;
  mined_pct: number;
  burned_krx: number;
  total_escrow_krx: number;
  total_real_inferences: number;
  /** Days of detail kept by the explorer; null when the full history is kept. */
  retention_days?: number | null;
}

export interface Block {
  hash: string;
  timestamp_ms: number;
  daa_score: number;
  blue_score: number;
  bits: number;
  difficulty: number;
  is_chain_block: boolean;
  tx_count: number;
  indexed_at: number;
  /** OPoI inference tag — 16 hex chars, null for pre-OPoI blocks. */
  opoi_tag: string | null;
  parents?: string[];
  children?: string[];
}

export interface TxOutput {
  output_index: number;
  address: string;
  amount_sompi: number;
}

export interface TxInput {
  input_index: number;
  prev_tx_id: string;
  prev_output_index: number;
  address: string;
  amount_sompi: number;
}

export interface Transaction {
  tx_id: string;
  block_hash: string;
  payload_hex: string;
  inputs_count: number;
  outputs_count: number;
  total_out_sompi: number;
  is_coinbase: boolean;
  /** True when the tx spends CSV escrow outputs (OPoI escrow claim). */
  spends_escrow?: boolean;
  // enriched fields (transaction detail endpoint only)
  /** Canonical acceptance from the node — not is_chain_block (which misses
   *  txs accepted via a chain block's mergeset). */
  is_accepted?: boolean;
  block?: { daa_score: number; timestamp_ms: number; is_chain_block: boolean };
  confirmations?: number;
  outputs?: TxOutput[];
  inputs?: TxInput[];
}

export interface AddressInfo {
  address: string;
  total_received_sompi: number;
  // null = whale count still being computed by the background task ("computing…")
  total_tx_count: number | null;
  transactions: AddressTx[];
}

export interface AddressTx {
  address: string;
  tx_id: string;
  amount_sompi: number;
  block_hash: string;
  daa_score: number;
}

/** Error body of the API; `message` is set when the hash may predate the retention window. */
export interface ApiErrorBody {
  error?: string;
  message?: string;
  retention_days?: number;
}

export class ApiError extends Error {
  constructor(public status: number, public body: ApiErrorBody, path: string) {
    super(`API ${status}${body.error ? ` — ${body.error}` : ""} (${path})`);
  }
}

async function get<T>(path: string): Promise<T> {
  const res = await fetch(`${API}${path}`, { cache: "no-store" });
  if (!res.ok) {
    let body: ApiErrorBody = {};
    try { body = await res.json(); } catch {}
    throw new ApiError(res.status, body, path);
  }
  return res.json();
}

export interface UtxoEntry {
  address: string;
  transaction_id: string;
  index: number;
  amount_sompi: number;
  script_version: number;
  script_public_key: string;
  block_daa_score: number;
  is_coinbase: boolean;
}

export interface AddressBalance {
  address: string;
  balance_sompi: number;
}

export interface ModelCapability {
  model: string;
  model_id_hex: string;
  miner_count: number;
  last_seen_daa: number;
  /** Hex escrow pubkeys (32 bytes = 64 chars) of miners active for this model. */
  miner_pubkeys: string[];
}

/** Tier reserve at the node's sink (H18): the pool the tier 5-7 bonus is paid from. */
export interface TierReserve {
  block_hash: string;
  daa_score: number;
  active: boolean;
  reserve_sompi: number;
  ask_average_sompi: number;
}

/** KRX rate the node prices requests at (H19), in 1e-10 USD per KRX. */
export interface KrxRate {
  block_hash: string;
  daa_score: number;
  active: boolean;
  rate: number;
  accepted_rate: number;
}

/** A service-eligible responder of a tier and the escrow key private requests are sealed to. */
export interface ServiceProvider {
  tier: number;
  model_id: string;
  model: string;
  identity: string;
  escrow_pubkey: string;
  /** Blocks of the window announcing this key. */
  blocks?: number;
}

/** `cohort`: the responders a private request must cover; `window`: recently active ones. */
export interface AiProviders {
  virtual_daa_score: number;
  window_daa: number;
  cohort: ServiceProvider[];
  window: ServiceProvider[];
}

/** Miners a keyless request awaits its key for (Ignition); `awaited_round` is 0 when it awaits none. */
export interface RequestKeyState {
  pending: boolean;
  awaited_round: number;
  awaited_escrows: string[];
  deadline_daa: number;
  released_round: number;
  virtual_daa_score: number;
}

/** One sealed answer to a private request; `body` is the hex response envelope. */
export interface SealedResponse {
  responder_pubkey: string;
  body: string;
  response_length: number;
  block_hash: string;
  daa_score: number;
}

export interface InferenceResult {
  tx_id: string;
  model: string;
  result_cid: string | null;
  result_block_hash: string | null;
  /** Answer text of a public request once fetched from IPFS; always null for a sealed one. */
  result_text: string | null;
  ipfs_url: string | null;
  result_daa_score: number | null;
  status: string;
  sealed: boolean;
  sealed_recipients: number | null;
  sealed_responses: SealedResponse[];
}

/** Inference activity over a period. Metadata only: never a prompt or an answer. */
export interface InferenceStats {
  period: "24h" | "7d" | "30d" | "all";
  now_ms: number;
  /** Start of the period (block time, ms); 0 = since genesis. */
  since_ms: number;
  bucket_ms: number;
  totals: {
    requests: number;
    answered: number;
    sealed: number;
    rewards_sompi: number;
    fees_sompi: number;
    median_delay_ms: number | null;
  };
  models: {
    model: string;
    requests: number;
    answered: number;
    median_delay_ms: number | null;
    avg_max_tokens: number | null;
    rewards_sompi: number;
  }[];
  responders: { escrow_pubkey: string | null; spk: string | null; paid_answers: number }[];
  buckets: { bucket_ms: number; requests: number; answered: number }[];
  recent: {
    tx_id: string;
    daa_score: number;
    timestamp_ms: number | null;
    model: string;
    max_tokens: number | null;
    inference_reward: number | null;
    priority_fee: number | null;
    sealed: boolean;
    sealed_recipients: number | null;
    answered: boolean;
    delay_ms: number | null;
    responder_pubkey: string | null;
    sealed_answers: number;
  }[];
}

export interface AiInferRequest {
  tx_id: string;
  block_hash: string;
  daa_score: number;
  model: string;
  prompt: string;
  max_tokens: number;
  /** Sompi paid to the miner who fulfils this request. 0 for legacy JSON-format requests. */
  inference_reward: number;
  /** Sompi burned as network priority fee. 0 for legacy JSON-format requests. */
  priority_fee: number;
  indexed_at: number;
  /** Post-hardfork: IPFS CIDv0 string (starts with "Qm"). Pre-hardfork: base64 SLM result. null = pending. */
  result: string | null;
  /** Pre-hardfork only: decoded SLM text. Post-hardfork always null (content lives on IPFS). */
  result_text: string | null;
  result_block_hash: string | null;
  result_daa_score: number | null;
  /** First 16 hex chars of blake2b(payload_bytes) — matches AiChallenge.request_hash_hex[0..16]. */
  payload_prefix: string | null;
}

export interface AiChallenge {
  tx_id: string;
  block_hash: string;
  daa_score: number;
  /** hex(response_hash[32]) — the AiResponse TX hash being challenged. */
  response_hash_hex: string;
  challenger_deposit: number;
  /** True if the challenger submitted a non-empty fraud proof. */
  fraud_proven: boolean;
  /** hex(proof_data[0..32]) = AiRequest payload hash embedded by keryx-challenger.
   *  First 16 chars match AiInferRequest.payload_prefix for cross-referencing. */
  request_hash_hex: string | null;
  indexed_at: number;
}

export interface GraphBlock {
  hash: string;
  daa_score: number;
  blue_score: number;
  is_chain_block: boolean;
  tx_count: number;
  timestamp_ms: number;
  parents: string[];
}

async function post<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    cache: "no-store",
  });
  if (!res.ok) {
    let detail = "";
    try { detail = (await res.json()).error ?? ""; } catch {}
    throw new Error(`API ${res.status}${detail ? ` — ${detail}` : ""} (${path})`);
  }
  return res.json();
}

export interface HashratePoint {
  timestamp_ms: number;
  hashrate_hps: number;
}

export interface HashrateHistory {
  points:   HashratePoint[];
  peak_hps: number;
}

export interface PeerInfo {
  ip: string;
  /** True = currently connected to this node; false = known from address book. */
  connected: boolean;
}

export interface GeoPoint {
  ip: string;
  connected: boolean;
  lat: number;
  lon: number;
  country: string;
  city: string;
}

export interface ConnectedPeer {
  id: string;
  country: string;
  country_code: string;
  user_agent: string;
  protocol_version: number;
  ping_ms: number;
  outbound: boolean;
  connected_ms: number;
  ibd: boolean;
}

export interface ConnectedPeers {
  server_version: string;
  peers: ConnectedPeer[];
}

export interface RichlistEntry {
  address: string;
  balance_sompi: number;
}

export interface RichlistResponse {
  entries: RichlistEntry[];
  total_addresses: number;
  /** Unix ms timestamp of last node-authoritative refresh. 0 = never refreshed. */
  last_refresh_ms: number;
}

export interface MarketData {
  price_usd: number;
  market_cap_usd: number;
  volume_24h_usd: number;
  change_24h_pct: number;
  high_24h_usd: number;
  low_24h_usd: number;
  circulating_supply_krx: number;
  updated_ms: number;
}

export interface HolderReward {
  address: string;
  is_miner: boolean;
  tip_daa?: number;
  window_daa?: number;
  balance_sompi?: number;
  production_24h_sompi?: number;
  paid_blues_24h?: number;
  ratio?: number;
  bracket_bps?: number;
  observed?: { tier: number; tier_model: string; ratio_bps: number } | null;
  next_bracket?: { bps: number; target_balance_sompi: number; need_sompi: number } | null;
  full_bracket_balance_sompi?: number;
  full_bracket_ratio?: number;
  /** Production the node counts for the bracket (raised on probation). */
  production_effective_sompi?: number;
  /** True when the latest 3 h slice of the window is more than twice the oldest one. */
  ratio_probation?: boolean;
  /** Mining income of the last 24 h; the base cut is also split by block tier. */
  income?: { tier_base_sompi?: number[] } | null;
}

export interface ServicePendingBurn {
  miner: string;
  miss_daa_score: number;
  consecutive_misses: number;
  burned_claims: number;
  burned_sompi: number;
  request_hash: string;
  /** Tier of the missed request, from First Contact; null when its request is not indexed. */
  tier?: number | null;
}

/** Standing of an address on one tier, from First Contact. */
export interface ServiceStrikeTier {
  tier: number;
  consecutive_misses: number;
  last_strike_daa_score: number | null;
  suspended_until_daa_score: number | null;
  lifetime_strikes: number;
}

export interface ServiceStrikes {
  address: string;
  identity: string;
  virtual_daa_score: number;
  is_miner: boolean;
  /** Strikes and new suspensions are kept per tier; the fields below then carry the worst tier. */
  per_tier?: boolean;
  consecutive_misses: number;
  last_strike_daa_score: number | null;
  suspended_until_daa_score: number | null;
  lifetime_strikes: number;
  tiers?: ServiceStrikeTier[];
  pending_burns: ServicePendingBurn[];
}

export interface ServiceStrikeSummary {
  virtual_daa_score: number;
  active_miners: number | null;
  struck_one_miss: number;
  struck_two_plus: number;
  suspended: number;
  /** Third miss in a row taken, suspension enforced once that miss is final. */
  suspension_pending?: number;
  /** Tiers with at least one count, from First Contact on. */
  tiers?: {
    tier: number;
    struck_one_miss: number;
    struck_two_plus: number;
    suspension_pending: number;
    suspended: number;
  }[];
}

/** Share of indexed blocks per PoM tier over a period. */
export interface TierShare {
  period: "1h" | "24h" | "7d";
  since_daa: number;
  to_daa: number;
  total_blocks: number;
  unknown_tier_blocks: number;
  tiers: { tier: number; blocks: number; pct: number }[];
}

export interface HolderRewardSummary {
  daa_score: number;
  active_miners: number;
  brackets: { bps: number; miners: number }[];
  probation: number;
  unknown: number;
}

export interface InferencesServed {
  address: string;
  served: number;
  answered?: number;
  by_model?: { model: string; tier: number | null; answered: number }[];
  last_daa_score: number | null;
  escrow_pubkeys: string[];
}

export interface ConcentrationProducer {
  key: string;
  /** Payout address, resolved by the API. Absent when the script is not a payout script. */
  address?: string | null;
  blocks: number;
  block_share: number;
  chain_blocks: number;
  chain_share: number;
  ratio: number;
  red_rate: number | null;
  self_ref: number;
  /** Version the miner announces in its coinbase — declarative, not proof of the binary run. */
  miner_version?: string;
  /** Number of distinct non-empty versions this producer announced over the window. */
  miner_versions?: number;
}

export interface ConcentrationStats {
  blocks: number;
  chain_blocks: number;
  daa_from: number;
  daa_to: number;
  network_red_rate: number | null;
  producers: ConcentrationProducer[];
}

export interface ChainConcentration {
  updated_at: number;
  by_address: ConcentrationStats;
  by_escrow: ConcentrationStats;
}

export const api = {
  info: () => get<NetworkInfo>("/api/v1/info"),
  blocks: (limit = 20, offset = 0) =>
    get<Block[]>(`/api/v1/blocks?limit=${limit}&offset=${offset}`),
  block: (hash: string) => get<Block>(`/api/v1/blocks/${encodeURIComponent(hash)}`),
  blockTxs: (hash: string) => get<Transaction[]>(`/api/v1/blocks/${encodeURIComponent(hash)}/txs`),
  transactions: (limit = 20, offset = 0) =>
    get<Transaction[]>(`/api/v1/transactions?limit=${limit}&offset=${offset}`),
  transaction: (id: string) => get<Transaction>(`/api/v1/transactions/${encodeURIComponent(id)}`),
  address: (addr: string, limit = 0, offset = 0) =>
    get<AddressInfo>(`/api/v1/addresses/${encodeURIComponent(addr)}?limit=${limit}&offset=${offset}`),
  // DAG graph inspector
  graph: (limit = 80) => get<GraphBlock[]>(`/api/v1/graph?limit=${limit}`),
  // Wallet endpoints
  balance: (addr: string) => get<AddressBalance>(`/api/v1/addresses/${encodeURIComponent(addr)}/balance`),
  utxos: (addr: string, limit = 400) => get<UtxoEntry[]>(`/api/v1/addresses/${encodeURIComponent(addr)}/utxos?limit=${limit}`),
  utxoCount: (addr: string) => get<{ count: number }>(`/api/v1/addresses/${encodeURIComponent(addr)}/utxos/count`),
  holderReward: (addr: string) => get<HolderReward>(`/api/v1/addresses/${encodeURIComponent(addr)}/holder-reward`),
  inferencesServed: (addr: string) =>
    get<InferencesServed>(`/api/v1/addresses/${encodeURIComponent(addr)}/inferences-served`),
  serviceStrikes: (addr: string) =>
    get<ServiceStrikes>(`/api/v1/addresses/${encodeURIComponent(addr)}/service-strikes`),
  serviceStrikeSummary: () =>
    get<ServiceStrikeSummary>(`/api/v1/service-strikes/summary`),
  holderRewardSummary: () =>
    get<HolderRewardSummary>(`/api/v1/holder-reward/summary`),
  tierShare: (period: "1h" | "24h" | "7d" = "24h") =>
    get<TierShare>(`/api/v1/stats/tier-share?period=${period}`),
  broadcast: (tx: unknown) => post<{ transaction_id: string }>("/api/v1/broadcast", tx),
  inferences: (limit = 20, offset = 0) =>
    get<AiInferRequest[]>(`/api/v1/infer?limit=${limit}&offset=${offset}`),
  inferenceResult: (txId: string) => get<InferenceResult>(`/api/v1/inference/${encodeURIComponent(txId)}`),
  aiProviders: () => get<AiProviders>("/api/v1/ai/providers"),
  inferStats: (period: InferenceStats["period"] = "7d") => get<InferenceStats>(`/api/v1/infer/stats?period=${period}`),
  challenges: (limit = 50, offset = 0) =>
    get<AiChallenge[]>(`/api/v1/challenges?limit=${limit}&offset=${offset}`),
  hashrateHistory: (period: "1h" | "24h" | "7d" | "30d" | "all" | "algo-v2" | "era-v3" | "era-v4" | "era-v6" = "24h") =>
    get<HashrateHistory>(`/api/v1/hashrate-history?period=${period}`),
  richlist: (limit = 100, offset = 0) =>
    get<RichlistResponse>(`/api/v1/richlist?limit=${limit}&offset=${offset}`),
  richlistRefresh: () => post<{ updated: number; total_known: number; refreshed_at_ms: number }>(
    "/api/v1/richlist/refresh", {}
  ),
  peers: () => get<PeerInfo[]>("/api/v1/peers"),
  peersGeo: () => get<GeoPoint[]>("/api/v1/peers/geo"),
  peersConnected: () => get<ConnectedPeers>("/api/v1/peers/connected"),
  capabilities: () => get<ModelCapability[]>("/api/v1/capabilities"),
  tierReserve: () => get<TierReserve>("/api/v1/tier-reserve"),
  requestKey: (txId: string) => get<RequestKeyState>(`/api/v1/ai/request-key/${txId}`),
  krxRate: () => get<KrxRate>("/api/v1/krx-rate"),
  rewardGrids: () => get<PublishedGrids>("/api/v1/reward-grids"),
  market: () => get<MarketData>("/api/v1/market"),
  chainConcentration: () => get<ChainConcentration>("/api/v1/chain-concentration"),
};

// Helpers
export const sompiToKrx = (sompi: number): string => {
  return (sompi / 1e8).toFixed(8).replace(/\.?0+$/, "") || "0";
};

export const formatHashrate = (hps: number): string => {
  if (hps <= 0) return "0 H/s";
  const units = ["H/s", "KH/s", "MH/s", "GH/s", "TH/s", "PH/s", "EH/s"];
  let i = 0;
  let v = hps;
  while (v >= 1000 && i < units.length - 1) { v /= 1000; i++; }
  return `${v.toFixed(2)} ${units[i]}`;
};

export const formatSupply = (krx: number): string => {
  if (krx >= 1e9) return `${(krx / 1e9).toFixed(3)} B`;
  if (krx >= 1e6) return `${(krx / 1e6).toFixed(3)} M`;
  return krx.toLocaleString('en-US', { maximumFractionDigits: 2 });
};

export const shortHash = (hash: string, len = 12): string => {
  if (!hash || hash.length <= len * 2) return hash;
  return `${hash.slice(0, len)}…${hash.slice(-6)}`;
};

export const formatTimestamp = (ms: number): string => {
  return new Date(ms).toISOString().replace("T", " ").slice(0, 19) + " UTC";
};
