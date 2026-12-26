/**
 * Deposit for the hosted inference service — computed and signed in the browser.
 *
 * The deposit address is the P2SH of a script with two branches: the user withdraws at any time
 * with their own key; the service key can only pay one inference request per spend, with the rest
 * returning to the deposit. The page rebuilds the script itself, so the address it funds never
 * depends on what the service says.
 */

import { schnorr } from "@noble/curves/secp256k1.js";
import { blake2b } from "@noble/hashes/blake2.js";
import { sha256 } from "@noble/hashes/sha2.js";
import {
  ADDRESS_VERSION_SCRIPT_HASH,
  INFERENCE_VAULT_SCRIPT_HEX,
  addressToScriptHex,
  buildP2SHScript,
  calcSchnorrSigHash,
  encodeKeryxAddress,
  hexToBytes,
  type SignedTx,
  type TxForSigning,
  type Utxo,
} from "./wallet";
import { minimumTxFeeSompi } from "./lineup";

const OP_IF = 0x63;
const OP_ELSE = 0x67;
const OP_ENDIF = 0x68;
const OP_TRUE = 0x51;
const OP_EQUAL = 0x87;
const OP_EQUALVERIFY = 0x88;
const OP_NUMEQUALVERIFY = 0x9d;
const OP_CHECKSIG = 0xac;
const OP_CHECKSIGVERIFY = 0xad;
const OP_TXINPUTCOUNT = 0xb3;
const OP_TXOUTPUTCOUNT = 0xb4;
const OP_TXINPUTSPK = 0xbf;
const OP_TXOUTPUTSPK = 0xc3;
const OP_0 = 0x00;
const OP_1 = 0x51;
const OP_2 = 0x52;
const OP_PUSHDATA1 = 0x4c;

const SIG_HASH_ALL = 0x01;
const MAX_SEQUENCE = BigInt("18446744073709551615");
const SUBNETWORK_ID_NATIVE = "0000000000000000000000000000000000000000";

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Pushes `data` the way the node's script builder does. */
function pushData(data: Uint8Array): number[] {
  if (data.length === 0) return [0x00];
  if (data.length <= 75) return [data.length, ...data];
  if (data.length <= 255) return [OP_PUSHDATA1, data.length, ...data];
  throw new Error("data too long for a script push");
}

export interface Deposit {
  /** Redeem script, hex. */
  script: string;
  /** scriptPublicKey of the deposit address, hex. */
  scriptPublicKey: string;
  address: string;
}

/** Builds the deposit of a user key and a service key (32-byte x-only, hex). */
export function buildDeposit(userPubkeyHex: string, servicePubkeyHex: string): Deposit {
  const hex64 = /^[0-9a-fA-F]{64}$/;
  if (!hex64.test(userPubkeyHex) || !hex64.test(servicePubkeyHex)) {
    throw new Error("public keys must be 64 hex characters");
  }
  const user = hexToBytes(userPubkeyHex.toLowerCase());
  const service = hexToBytes(servicePubkeyHex.toLowerCase());
  if (userPubkeyHex.toLowerCase() === servicePubkeyHex.toLowerCase()) throw new Error("the user and service keys must differ");
  // A script public key as the introspection opcodes push it: big-endian version, then the script.
  const vault = Uint8Array.from([0x00, 0x00, ...hexToBytes(INFERENCE_VAULT_SCRIPT_HEX)]);
  const script = Uint8Array.from([
    OP_IF, ...pushData(user), OP_CHECKSIG,
    OP_ELSE, ...pushData(service), OP_CHECKSIGVERIFY,
    OP_TXINPUTCOUNT, OP_1, OP_NUMEQUALVERIFY,
    OP_TXOUTPUTCOUNT, OP_2, OP_NUMEQUALVERIFY,
    OP_1, OP_TXOUTPUTSPK, ...pushData(vault), OP_EQUALVERIFY,
    OP_0, OP_TXINPUTSPK, OP_0, OP_TXOUTPUTSPK, OP_EQUAL,
    OP_ENDIF,
  ]);
  const hash = blake2b(script, { dkLen: 32 });
  return {
    script: toHex(script),
    scriptPublicKey: toHex(buildP2SHScript(hash)),
    address: encodeKeryxAddress(ADDRESS_VERSION_SCRIPT_HASH, hash),
  };
}

/**
 * Signs the terms of an account with the user's key: the service opens the account, or issues a
 * new API key for it, only against this signature. `timestamp` is in seconds.
 */
export function signDepositAuth(
  network: string,
  userPubkeyHex: string,
  dailySompi: number,
  timestamp: number,
  privateKeyHex: string
): string {
  const text = `KeryxDepositAuthV2|${network}|${userPubkeyHex.toLowerCase()}|${dailySompi}|${timestamp}`;
  return toHex(schnorr.sign(sha256(new TextEncoder().encode(text)), hexToBytes(privateKeyHex)));
}

/** Most deposit outputs one withdrawal spends: more would pass the network's mass limit. */
export const MAX_WITHDRAW_INPUTS = 50;

/** Network fee of a withdrawal of `inputs` deposit outputs at `daa`; their script makes them larger than a wallet's. */
export function withdrawFeeSompi(daa: number, inputs: number): number {
  return Math.max(minimumTxFeeSompi(daa), (600 + 1_400 * inputs) * 100);
}

/**
 * Withdraws the largest confirmed deposit outputs, up to MAX_WITHDRAW_INPUTS, to `toAddress`,
 * signed on the user branch. `remaining` counts the confirmed outputs left for another withdrawal.
 */
export function buildWithdrawTx(
  deposit: Deposit,
  utxos: Utxo[],
  toAddress: string,
  privateKeyHex: string,
  daa: number
): { tx: SignedTx; totalIn: number; amount: number; feeSompi: number; remaining: number } {
  const confirmed = utxos
    .filter((u) => u.block_daa_score > 0 && u.script_public_key.toLowerCase() === deposit.scriptPublicKey)
    .sort((a, b) => b.amount_sompi - a.amount_sompi);
  const spendable = confirmed.slice(0, MAX_WITHDRAW_INPUTS);
  if (spendable.length === 0) throw new Error("The deposit holds no confirmed funds.");
  const totalIn = spendable.reduce((sum, u) => sum + u.amount_sompi, 0);
  if (!Number.isSafeInteger(totalIn)) throw new Error("deposit total outside the safe integer range");
  const feeSompi = withdrawFeeSompi(daa, spendable.length);
  const amount = totalIn - feeSompi;
  if (amount <= 0) throw new Error("The deposit does not cover the network fee.");

  const outputs = [{ amount, script_version: 0, script_public_key: addressToScriptHex(toAddress) }];
  const forSigning: TxForSigning = {
    version: 0,
    inputs: spendable.map((u) => ({
      transaction_id: u.transaction_id,
      index: u.index,
      sequence: MAX_SEQUENCE,
      sig_op_count: 1,
      utxo: {
        amount_sompi: u.amount_sompi,
        script_version: u.script_version,
        script_public_key: u.script_public_key,
      },
    })),
    outputs,
    lock_time: 0n,
    subnetwork_id: SUBNETWORK_ID_NATIVE,
    gas: 0n,
    payload: new Uint8Array(0),
  };
  const key = hexToBytes(privateKeyHex);
  const redeem = hexToBytes(deposit.script);
  const inputs = spendable.map((u, i) => {
    const signature = schnorr.sign(calcSchnorrSigHash(forSigning, i), key);
    // <signature + hash type> TRUE <redeem script>: TRUE selects the user branch.
    const sigScript = Uint8Array.from([
      ...pushData(Uint8Array.from([...signature, SIG_HASH_ALL])),
      OP_TRUE,
      ...pushData(redeem),
    ]);
    return {
      transaction_id: u.transaction_id,
      index: u.index,
      signature_script: toHex(sigScript),
      sequence: MAX_SEQUENCE.toString(),
      sig_op_count: 1,
    };
  });
  return {
    tx: { version: 0, inputs, outputs, lock_time: 0, subnetwork_id: SUBNETWORK_ID_NATIVE, gas: 0, payload: "" },
    totalIn,
    amount,
    feeSompi,
    remaining: confirmed.length - spendable.length,
  };
}
