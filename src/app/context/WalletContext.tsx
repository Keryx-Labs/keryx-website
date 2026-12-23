"use client";

import {
  createContext,
  useContext,
  useState,
  useCallback,
  useEffect,
  type ReactNode,
} from "react";
import { deriveKey, type WalletKey } from "@/lib/wallet";
import { saveSession, loadSession, clearSession, hasSession } from "@/lib/session";

// ── Types ─────────────────────────────────────────────────────────────────────

export interface WalletState {
  key: WalletKey;
  mnemonic: string;
}

interface WalletContextValue {
  /** Decrypted wallet — null when locked or no session. */
  wallet: WalletState | null;
  /** True when an encrypted session exists in localStorage (ready to unlock with password). */
  sessionExists: boolean;
  /**
   * First-time setup: encrypt the mnemonic with the given password and unlock.
   */
  setup: (mnemonic: string, password: string) => Promise<void>;
  /**
   * Unlock an existing session using the password.
   * Returns false if the password is wrong.
   */
  unlock: (password: string) => Promise<boolean>;
  /** Clear the session and lock the wallet. */
  disconnect: () => void;
  /** Lock the wallet; the encrypted session stays, so the password alone reopens it. */
  lock: () => void;
}

// ── Context ───────────────────────────────────────────────────────────────────

const WalletCtx = createContext<WalletContextValue | null>(null);

// Re-lock the wallet after this much user inactivity. The encrypted session
// stays in localStorage, so the user only has to re-enter their password.
const AUTO_LOCK_MS = 15 * 60 * 1000;

export function WalletProvider({ children }: { children: ReactNode }) {
  const [wallet, setWallet]               = useState<WalletState | null>(null);
  const [sessionExists, setSessionExists] = useState(false);

  // Initialise sessionExists on the client only (localStorage is not available in SSR).
  useEffect(() => {
    setSessionExists(hasSession());
  }, []);

  // Inactivity auto-lock: any user interaction resets the timer.
  useEffect(() => {
    if (!wallet) return;
    let timer: ReturnType<typeof setTimeout>;
    const reset = () => {
      clearTimeout(timer);
      timer = setTimeout(() => setWallet(null), AUTO_LOCK_MS);
    };
    const events = ["mousedown", "keydown", "touchstart", "scroll"] as const;
    events.forEach((e) => window.addEventListener(e, reset, { passive: true }));
    reset();
    return () => {
      clearTimeout(timer);
      events.forEach((e) => window.removeEventListener(e, reset));
    };
  }, [wallet]);

  const setup = useCallback(async (mnemonic: string, password: string) => {
    const key = deriveKey(mnemonic);
    await saveSession(mnemonic, password);
    setWallet({ key, mnemonic });
    setSessionExists(true);
  }, []);

  const unlock = useCallback(async (password: string): Promise<boolean> => {
    const mnemonic = await loadSession(password);
    if (!mnemonic) return false;
    const key = deriveKey(mnemonic);
    setWallet({ key, mnemonic });
    return true;
  }, []);

  const disconnect = useCallback(() => {
    clearSession();
    setWallet(null);
    setSessionExists(false);
  }, []);

  const lock = useCallback(() => setWallet(null), []);

  return (
    <WalletCtx.Provider value={{ wallet, sessionExists, setup, unlock, disconnect, lock }}>
      {children}
    </WalletCtx.Provider>
  );
}

export function useWallet(): WalletContextValue {
  const ctx = useContext(WalletCtx);
  if (!ctx) throw new Error("useWallet must be used inside WalletProvider");
  return ctx;
}
