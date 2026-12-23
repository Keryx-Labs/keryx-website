import { api, UtxoEntry } from "@/lib/api";

// Coins this wallet just spent. The API lists the confirmed set, so they stay in it until their
// spender is mined. Kept in the browser: the wallet and the chat are separate pages.

/** Past this a spender that was never mined is gone from the mempool: its coins can be used again. */
const SPENT_TTL_MS = 10 * 60 * 1000;
/** Coins remembered at most, the latest ones: a long consolidation spends far more. */
const MAX_SPENT = 4_000;
const SEND_ATTEMPTS = 3;
const RETRY_DELAY_MS = 1_000;
/** Change is confirmed within seconds; past this the wait is given up. */
const CHANGE_WAIT_MS = 30_000;
const CHANGE_POLL_MS = 2_000;

interface Outpoint { transaction_id: string; index: number }

const slot = (address: string) => `krx_spent:${address}`;
const keyOf = (o: Outpoint) => `${o.transaction_id}:${o.index}`;
const memory = new Map<string, Record<string, number>>();

function loadSpent(address: string): Record<string, number> {
  let stored: unknown;
  try {
    stored = JSON.parse(localStorage.getItem(slot(address)) ?? "{}");
  } catch {
    stored = {};
  }
  const all = { ...memory.get(address), ...(stored && typeof stored === "object" ? stored : {}) } as Record<string, number>;
  const oldest = Date.now() - SPENT_TTL_MS;
  return Object.fromEntries(Object.entries(all).filter(([, at]) => at > oldest));
}

export function markSpent(address: string, outpoints: Outpoint[]): void {
  const now = Object.fromEntries(outpoints.map((o) => [keyOf(o), Date.now()]));
  const latest = Object.entries({ ...loadSpent(address), ...now }).sort((a, b) => b[1] - a[1]).slice(0, MAX_SPENT);
  const spent = Object.fromEntries(latest);
  memory.set(address, spent);
  try {
    localStorage.setItem(slot(address), JSON.stringify(spent));
  } catch {
    // Browser storage refused: the list lasts for this page only.
  }
}

/** `utxos` without the coins already spent by a transaction still on its way. */
export function withoutSpent<T extends Outpoint>(address: string, utxos: T[]): T[] {
  const spent = loadSpent(address);
  return utxos.filter((u) => !(keyOf(u) in spent));
}

/**
 * Coins of `address` that no transaction on its way spends. When they are not `enough` only
 * because the change of the last ones is not confirmed yet, waits for it.
 */
export async function spendableUtxos(
  address: string, limit: number | undefined, enough: (utxos: UtxoEntry[]) => boolean, onWait?: () => void
): Promise<UtxoEntry[]> {
  const all = await api.utxos(address, limit);
  let free = withoutSpent(address, all);
  if (enough(free) || !enough(all)) return free;
  onWait?.();
  const deadline = Date.now() + CHANGE_WAIT_MS;
  while (!enough(free) && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, CHANGE_POLL_MS));
    free = withoutSpent(address, await api.utxos(address, limit));
  }
  return free;
}

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The coin a refused transaction shares with one of the mempool, if that is why it was refused. */
export function conflictingOutpoint(e: unknown): Outpoint | null {
  const m = /\(?([0-9a-f]{64}),? *:?(\d+)\)? already spent by transaction/i.exec(messageOf(e));
  return m ? { transaction_id: m[1], index: Number(m[2]) } : null;
}

/** Whether a private request was refused because miners joined the cohort after it was read. */
export const isCohortChange = (e: unknown) => /is not sealed to \d+ of the \d+ escrow keys/.test(messageOf(e));

/**
 * Broadcasts a signed transaction of `address` and marks its coins as spent. When the reply is
 * lost the same transaction is sent again: the network takes it only once.
 */
export async function broadcastSpend(address: string, tx: { inputs: Outpoint[] }): Promise<string> {
  for (let attempt = 1; ; attempt++) {
    try {
      const { transaction_id } = await api.broadcast(tx);
      markSpent(address, tx.inputs);
      return transaction_id;
    } catch (e) {
      const known = /transaction ([0-9a-f]{64}) (?:is already in the mempool|was already accepted)/.exec(messageOf(e));
      if (known) {
        markSpent(address, tx.inputs);
        return known[1];
      }
      const conflict = conflictingOutpoint(e);
      if (conflict) markSpent(address, [conflict]);
      // Anything but a refusal may have gone through, and so may the first of several sends.
      const refused = /^API 4|Node rejected transaction|Nothing has been sent/.test(messageOf(e));
      if (refused && attempt === 1) throw e;
      if (refused || attempt >= SEND_ATTEMPTS) {
        markSpent(address, tx.inputs);
        throw new Error(`No reply from the network (${messageOf(e)}). The transaction may have been sent: check your balance before sending again.`);
      }
      await new Promise((r) => setTimeout(r, RETRY_DELAY_MS));
    }
  }
}
