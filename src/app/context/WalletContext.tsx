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
import { forgetOpen, isKeptOpen, keepOpen, reopen, touchOpen } from "@/lib/keepOpen";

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
  /** True while a wallet left open on the previous page is being reopened. */
  reopening: boolean;
  /**
   * First-time setup: encrypt the mnemonic with the given password and unlock.
   */
  setup: (mnemonic: string, password: string) => Promise<void>;
  /**
   * Unlock an existing session using the password.
   * Returns false if the password is wrong.
   */
  unlock: (password: string) => Promise<boolean>;
  /** Whether `password` is the one of the open wallet. */
  checkPassword: (password: string) => Promise<boolean>;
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
  const [reopening, setReopening]         = useState(isKeptOpen);

  // Initialise sessionExists on the client only (localStorage is not available in SSR).
  useEffect(() => {
    setSessionExists(hasSession());
    if (!isKeptOpen()) return;
    reopen(AUTO_LOCK_MS)
      .then((mnemonic) => {
        if (mnemonic && hasSession()) setWallet({ key: deriveKey(mnemonic), mnemonic });
      })
      .finally(() => setReopening(false));
  }, []);

  // A page restored by the Back button must not stay open once the wallet was locked elsewhere.
  useEffect(() => {
    const shown = (e: PageTransitionEvent) => {
      if (!e.persisted) return;
      reopen(AUTO_LOCK_MS).then((mnemonic) => { if (!mnemonic) setWallet(null); });
    };
    window.addEventListener("pageshow", shown);
    return () => window.removeEventListener("pageshow", shown);
  }, []);

  // Inactivity auto-lock: any user interaction resets the timer.
  useEffect(() => {
    if (!wallet) return;
    let timer: ReturnType<typeof setTimeout>;
    const reset = () => {
      clearTimeout(timer);
      touchOpen();
      timer = setTimeout(() => { forgetOpen(); setWallet(null); }, AUTO_LOCK_MS);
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
    await keepOpen(mnemonic);
    setWallet({ key, mnemonic });
    setSessionExists(true);
  }, []);

  const unlock = useCallback(async (password: string): Promise<boolean> => {
    const mnemonic = await loadSession(password);
    if (!mnemonic) return false;
    const key = deriveKey(mnemonic);
    await keepOpen(mnemonic);
    setWallet({ key, mnemonic });
    return true;
  }, []);

  const checkPassword = useCallback(
    async (password: string) => wallet !== null && (await loadSession(password)) === wallet.mnemonic,
    [wallet],
  );

  const disconnect = useCallback(() => {
    clearSession();
    forgetOpen();
    setWallet(null);
    setSessionExists(false);
  }, []);

  const lock = useCallback(() => {
    forgetOpen();
    setWallet(null);
  }, []);

  return (
    <WalletCtx.Provider value={{ wallet, sessionExists, reopening, setup, unlock, checkPassword, disconnect, lock }}>
      {children}
    </WalletCtx.Provider>
  );
}

export function useWallet(): WalletContextValue {
  const ctx = useContext(WalletCtx);
  if (!ctx) throw new Error("useWallet must be used inside WalletProvider");
  return ctx;
}
