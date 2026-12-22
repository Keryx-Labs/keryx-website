/**
 * Encrypted wallet session stored in localStorage (persists across reboots).
 *
 * Mnemonic is encrypted with AES-256-GCM. The key is derived from the user's
 * password via PBKDF2-SHA256 (600k iterations; legacy 100k sessions are
 * upgraded on unlock). The password is never stored — only the
 * salt/IV/ciphertext live in localStorage.
 *
 * To clear the session the user must click "Disconnect" (or clear browser data).
 */

const STORAGE_KEY = "krx_sess";

// OWASP-recommended PBKDF2-SHA256 work factor. Sessions saved before this
// field existed used 100k iterations — loadSession falls back to that value.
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

/** Encrypts the mnemonic with the given password and writes to localStorage. */
export async function saveSession(mnemonic: string, password: string): Promise<void> {
  const salt = toArrayBuffer(crypto.getRandomValues(new Uint8Array(16)));
  const iv   = toArrayBuffer(crypto.getRandomValues(new Uint8Array(12)));
  const key  = await pbkdf2Key(password, salt, PBKDF2_ITERATIONS);
  const ct   = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    new TextEncoder().encode(mnemonic)
  );
  const data: SessionData = {
    salt: bytesToHex(salt),
    iv:   bytesToHex(iv),
    ct:   bytesToHex(new Uint8Array(ct)),
    it:   PBKDF2_ITERATIONS,
  };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
}

/**
 * Decrypts the mnemonic from localStorage using the given password.
 * Returns `null` if no session exists or the password is wrong.
 */
export async function loadSession(password: string): Promise<string | null> {
  const raw = localStorage.getItem(STORAGE_KEY);
  if (!raw) return null;
  try {
    const { salt, iv, ct, it }: SessionData = JSON.parse(raw);
    const iterations = it ?? LEGACY_ITERATIONS;
    const key   = await pbkdf2Key(password, toArrayBuffer(hexToBytes(salt)), iterations);
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: toArrayBuffer(hexToBytes(iv)) },
      key,
      toArrayBuffer(hexToBytes(ct))
    );
    const mnemonic = new TextDecoder().decode(plain);
    // Transparently re-encrypt legacy sessions at the current work factor.
    if (iterations < PBKDF2_ITERATIONS) {
      await saveSession(mnemonic, password);
    }
    return mnemonic;
  } catch {
    return null; // wrong password or corrupted data
  }
}

/** Returns true if an encrypted session exists in localStorage. */
export function hasSession(): boolean {
  if (typeof window === "undefined") return false;
  return !!localStorage.getItem(STORAGE_KEY);
}

/** Clears the session (called on disconnect). */
export function clearSession(): void {
  localStorage.removeItem(STORAGE_KEY);
}
