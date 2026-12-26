/**
 * Encrypted wallets saved in localStorage (persist across reboots).
 *
 * Each mnemonic is encrypted with AES-256-GCM. The key is derived from the user's
 * password via PBKDF2-SHA256 (600k iterations; legacy 100k sessions are
 * upgraded on unlock). The password is never stored — only the
 * salt/IV/ciphertext live in localStorage, next to the name and the address.
 */

const WALLETS_KEY = "krx_wallets";
/** Wallet opened last, offered first. */
const LAST_KEY = "krx_wallet_last";
/** Single wallet saved by earlier versions of the site. */
const LEGACY_KEY = "krx_sess";

export const MAX_WALLET_NAME = 40;

// OWASP-recommended PBKDF2-SHA256 work factor. Sessions saved before this
// field existed used 100k iterations — decrypt falls back to that value.
const PBKDF2_ITERATIONS = 600_000;
const LEGACY_ITERATIONS = 100_000;

interface SessionData {
  salt: string; // 16 bytes, hex
  iv:   string; // 12 bytes, hex
  ct:   string; // ciphertext, hex
  it?:  number; // PBKDF2 iterations (absent = legacy 100k session)
}

function hexToBytes(hex: string): Uint8Array {
  const arr = new Uint8Array(hex.length / 2);
  for (let i = 0; i < arr.length; i++) {
    arr[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return arr;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

// Wrapping with `new Uint8Array(x)` ensures the buffer is a plain ArrayBuffer
// (not SharedArrayBuffer), which is required by the SubtleCrypto typings.
function toArrayBuffer(src: Uint8Array): Uint8Array<ArrayBuffer> {
  return new Uint8Array(src) as Uint8Array<ArrayBuffer>;
}

async function pbkdf2Key(password: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const enc = new TextEncoder();
  const material = await crypto.subtle.importKey(
    "raw", enc.encode(password), "PBKDF2", false, ["deriveKey"]
  );
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: toArrayBuffer(salt), iterations, hash: "SHA-256" },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

export interface SavedWallet {
  id: string;
  name: string;
  /** Null for a wallet saved by an earlier version, until it is opened. */
  address: string | null;
}

type StoredWallet = SavedWallet & SessionData;

async function encrypt(mnemonic: string, password: string): Promise<SessionData> {
  const salt = toArrayBuffer(crypto.getRandomValues(new Uint8Array(16)));
  const iv   = toArrayBuffer(crypto.getRandomValues(new Uint8Array(12)));
  const key  = await pbkdf2Key(password, salt, PBKDF2_ITERATIONS);
  const ct   = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    new TextEncoder().encode(mnemonic)
  );
  return {
    salt: bytesToHex(salt),
    iv:   bytesToHex(iv),
    ct:   bytesToHex(new Uint8Array(ct)),
    it:   PBKDF2_ITERATIONS,
  };
}

async function decrypt({ salt, iv, ct, it }: SessionData, password: string): Promise<string | null> {
  try {
    const key   = await pbkdf2Key(password, toArrayBuffer(hexToBytes(salt)), it ?? LEGACY_ITERATIONS);
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: toArrayBuffer(hexToBytes(iv)) },
      key,
      toArrayBuffer(hexToBytes(ct))
    );
    return new TextDecoder().decode(plain);
  } catch {
    return null; // wrong password or corrupted data
  }
}

function write(list: StoredWallet[]): void {
  localStorage.setItem(WALLETS_KEY, JSON.stringify(list));
}

/** The saved wallets. Throws when the list cannot be read, so that it is never overwritten. */
function read(): StoredWallet[] {
  const list = JSON.parse(localStorage.getItem(WALLETS_KEY) ?? "[]") as StoredWallet[];
  if (!Array.isArray(list)) throw new Error("The saved wallets of this browser cannot be read.");
  const legacy = localStorage.getItem(LEGACY_KEY);
  if (!legacy) return list;
  let data: SessionData;
  try {
    data = JSON.parse(legacy);
  } catch {
    return list;
  }
  if (!list.some((w) => w.ct === data.ct)) {
    list.push({ ...data, id: crypto.randomUUID(), name: walletName("", list), address: null });
    write(list);
  }
  localStorage.removeItem(LEGACY_KEY);
  return list;
}

/** `name` cleaned up, or the first free "Wallet N". */
function walletName(name: string, list: SavedWallet[]): string {
  const clean = name.trim().slice(0, MAX_WALLET_NAME);
  if (clean) return clean;
  let n = 1;
  while (list.some((w) => w.name === `Wallet ${n}`)) n++;
  return `Wallet ${n}`;
}

/** The saved wallets, the one opened last first. */
export function listWallets(): SavedWallet[] {
  if (typeof window === "undefined") return [];
  try {
    const last = localStorage.getItem(LAST_KEY);
    return read()
      .map(({ id, name, address }) => ({ id, name, address }))
      .sort((a, b) => Number(b.id === last) - Number(a.id === last));
  } catch {
    return [];
  }
}

/** Saves a wallet. One already saved at this address takes the new password, and the new name if any. */
export async function saveWallet(mnemonic: string, address: string, password: string, name: string): Promise<void> {
  const data = await encrypt(mnemonic, password);
  const list = read();
  const known = list.find((w) => w.address === address);
  if (known) Object.assign(known, data, name.trim() ? { name: walletName(name, list) } : {});
  else list.push({ ...data, id: crypto.randomUUID(), name: walletName(name, list), address });
  write(list);
  localStorage.setItem(LAST_KEY, (known ?? list[list.length - 1]).id);
}

/** The mnemonic of a saved wallet; `null` when it is missing or the password is wrong. */
export async function openWallet(id: string, password: string, addressOf: (mnemonic: string) => string): Promise<string | null> {
  const stored = read().find((w) => w.id === id);
  const mnemonic = stored ? await decrypt(stored, password) : null;
  if (!stored || mnemonic === null) return null;
  const address = addressOf(mnemonic);
  // Sessions of an earlier work factor are encrypted again at the current one.
  const data = (stored.it ?? LEGACY_ITERATIONS) < PBKDF2_ITERATIONS ? await encrypt(mnemonic, password) : null;
  try {
    // A wallet saved by an earlier version may turn out to be one of the others.
    const list = read().filter((w) => w.id === id || w.address !== address);
    const entry = list.find((w) => w.id === id);
    if (entry) {
      Object.assign(entry, data ?? {}, { address });
      write(list);
      localStorage.setItem(LAST_KEY, id);
    }
  } catch {
    // Storage refused: the wallet still opens.
  }
  return mnemonic;
}

/** Whether `password` is the one `mnemonic` is saved with at `address`. */
export async function isPasswordOf(address: string, mnemonic: string, password: string): Promise<boolean> {
  const stored = read().find((w) => w.address === address);
  return !!stored && (await decrypt(stored, password)) === mnemonic;
}

export function renameWallet(id: string, name: string): void {
  const list = read();
  const entry = list.find((w) => w.id === id);
  if (!entry || !name.trim()) return;
  entry.name = walletName(name, list);
  write(list);
}

export function removeWallet(id: string): void {
  write(read().filter((w) => w.id !== id));
}
