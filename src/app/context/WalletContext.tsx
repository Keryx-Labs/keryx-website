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
import { isPasswordOf, listWallets, openWallet, removeWallet, renameWallet, saveWallet, type SavedWallet } from "@/lib/session";
import { forgetOpen, isKeptOpen, keepOpen, reopen, touchOpen } from "@/lib/keepOpen";

// ── Types ─────────────────────────────────────────────────────────────────────

export interface WalletState {
  key: WalletKey;
  mnemonic: string;
}

interface WalletContextValue {
  /** Decrypted wallet — null when locked or no session. */
  wallet: WalletState | null;
  /** Wallets saved in this browser, the one opened last first. */
  wallets: SavedWallet[];
  /** True while a wallet left open on the previous page is being reopened. */
  reopening: boolean;
  /**
   * Save a wallet, encrypted with the given password, and unlock it.
   */
  setup: (mnemonic: string, password: string, name: string) => Promise<void>;
  /**
   * Unlock a saved wallet using its password.
   * Returns false if the password is wrong.
   */
  unlock: (id: string, password: string) => Promise<boolean>;
  /** Whether `password` is the one of the open wallet. */
  checkPassword: (password: string) => Promise<boolean>;
  rename: (id: string, name: string) => void;
  /** Delete a saved wallet from this browser, and lock it if it is open. */
  remove: (id: string) => void;
  /** Lock the wallet; it stays saved, so its password alone reopens it. */
  lock: () => void;
}

// ── Context ───────────────────────────────────────────────────────────────────

const WalletCtx = createContext<WalletContextValue | null>(null);

// Re-lock the wallet after this much user inactivity. The encrypted wallet
// stays in localStorage, so the user only has to re-enter their password.
const AUTO_LOCK_MS = 15 * 60 * 1000;

export function WalletProvider({ children }: { children: ReactNode }) {
  const [wallet, setWallet]               = useState<WalletState | null>(null);
  const [wallets, setWallets]             = useState<SavedWallet[]>([]);
  const [reopening, setReopening]         = useState(isKeptOpen);

  // Read the saved wallets on the client only (localStorage is not available in SSR).
  useEffect(() => {
    setWallets(listWallets());
    if (!isKeptOpen()) return;
    reopen(AUTO_LOCK_MS)
      .then((mnemonic) => {
        if (!mnemonic) return;
        const key = deriveKey(mnemonic);
        if (listWallets().some((w) => w.address === key.address)) setWallet({ key, mnemonic });
        else forgetOpen();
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

  const setup = useCallback(async (mnemonic: string, password: string, name: string) => {
    const key = deriveKey(mnemonic);
    await saveWallet(mnemonic, key.address, password, name);
    await keepOpen(mnemonic);
    setWallet({ key, mnemonic });
    setWallets(listWallets());
  }, []);

  const unlock = useCallback(async (id: string, password: string): Promise<boolean> => {
    const mnemonic = await openWallet(id, password, (m) => deriveKey(m).address);
    if (!mnemonic) return false;
    const key = deriveKey(mnemonic);
    await keepOpen(mnemonic);
    setWallets(listWallets());
    setWallet({ key, mnemonic });
    return true;
  }, []);

  const checkPassword = useCallback(
    async (password: string) => wallet !== null && isPasswordOf(wallet.key.address, wallet.mnemonic, password),
    [wallet],
  );

  const rename = useCallback((id: string, name: string) => {
    renameWallet(id, name);
    setWallets(listWallets());
  }, []);

  const remove = useCallback((id: string) => {
    const open = listWallets().find((w) => w.id === id)?.address === wallet?.key.address;
    removeWallet(id);
    setWallets(listWallets());
    if (!wallet || !open) return;
    forgetOpen();
    setWallet(null);
  }, [wallet]);

  const lock = useCallback(() => {
    forgetOpen();
    setWallets(listWallets());
    setWallet(null);
  }, []);

  return (
    <WalletCtx.Provider value={{ wallet, wallets, reopening, setup, unlock, checkPassword, rename, remove, lock }}>
      {children}
    </WalletCtx.Provider>
  );
}

export function useWallet(): WalletContextValue {
  const ctx = useContext(WalletCtx);
  if (!ctx) throw new Error("useWallet must be used inside WalletProvider");
  return ctx;
}
