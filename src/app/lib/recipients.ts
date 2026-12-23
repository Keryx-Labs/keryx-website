/** Named addresses of a wallet, kept in this browser only. */

export interface Recipient { name: string; address: string }

export const MAX_RECIPIENTS = 100;
export const MAX_NAME = 40;

const slot = (owner: string) => `krx_recipients:${owner}`;

export function loadRecipients(owner: string): Recipient[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(slot(owner)) ?? "[]");
    if (!Array.isArray(list)) return [];
    return list.filter((r): r is Recipient => typeof r?.name === "string" && typeof r?.address === "string");
  } catch {
    return [];
  }
}

/** Throws when the browser refuses to store the list. */
export function saveRecipients(owner: string, list: Recipient[]): void {
  localStorage.setItem(slot(owner), JSON.stringify(list));
}
