/**
 * Deposit for the hosted inference service — computed and signed in the browser.
 *
 * The deposit address is the P2SH of a script with two branches: the user withdraws at any time
 * with their own key; the service key can only pay one inference request per spend, with the
 * change returning to the deposit and at most `cap` sompi leaving. With a float key, the service's
 * float may also complete the last request of an output too small to leave change, taking back at
 * most what it added, and every request leaves at most 0.3 KRX of fee. The page rebuilds the script itself, so the address it funds never depends
 * on what the service says.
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

const OP_IF = 0x63;
const OP_ELSE = 0x67;
const OP_ENDIF = 0x68;
const OP_TRUE = 0x51;
const OP_VERIFY = 0x69;
const OP_EQUAL = 0x87;
const OP_EQUALVERIFY = 0x88;
const OP_ADD = 0x93;
const OP_SUB = 0x94;
const OP_NUMEQUALVERIFY = 0x9d;
const OP_LESSTHANOREQUAL = 0xa1;
const OP_CHECKSIG = 0xac;
const OP_CHECKSIGVERIFY = 0xad;
const OP_TXINPUTCOUNT = 0xb3;
const OP_TXOUTPUTCOUNT = 0xb4;
const OP_TXINPUTINDEX = 0xb9;
const OP_TXINPUTAMOUNT = 0xbe;
const OP_TXINPUTSPK = 0xbf;
const OP_TXOUTPUTAMOUNT = 0xc2;
const OP_TXOUTPUTSPK = 0xc3;
const OP_PUSHDATA1 = 0x4c;

const SIG_HASH_ALL = 0x01;
const MAX_SEQUENCE = BigInt("18446744073709551615");
const SUBNETWORK_ID_NATIVE = "0000000000000000000000000000000000000000";

/** Network minimum fee of any transaction, in sompi. */
export const MIN_TX_FEE_SOMPI = 30_000_000;
/** Most fee a request paid from a deposit with a float may leave to the network. */
const MAX_REQUEST_FEE_SOMPI = 30_000_000;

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

/** Pushes a non-negative integer the way the node's script builder does. */
function pushNumber(n: number): number[] {
  if (!Number.isSafeInteger(n) || n < 0) throw new Error("invalid script number");
  if (n === 0) return [0x00];
  if (n <= 16) return [0x50 + n];
  const bytes: number[] = [];
  let rest = BigInt(n);
  while (rest > 0n) {
    bytes.push(Number(rest & 0xffn));
    rest >>= 8n;
  }
  // The top bit is the sign: a set top bit needs one more zero byte to stay positive.
  if (bytes[bytes.length - 1] & 0x80) bytes.push(0x00);
  return pushData(Uint8Array.from(bytes));
}

export interface Deposit {
  /** Redeem script, hex. */
  script: string;
  /** scriptPublicKey of the deposit address, hex. */
  scriptPublicKey: string;
  address: string;
  capSompi: number;
  /** The float key, when the deposit accepts a float-completed last request. */
  floatPubkey: string | null;
}

/**
 * Builds the deposit for a user key, a service key, an optional float key (all 32-byte x-only,
 * hex) and a per-request cap in sompi.
 */
export function buildDeposit(
  userPubkeyHex: string,
  servicePubkeyHex: string,
  capSompi: number,
  floatPubkeyHex: string | null = null
): Deposit {
  const hex64 = /^[0-9a-fA-F]{64}$/;
  if (!hex64.test(userPubkeyHex) || !hex64.test(servicePubkeyHex) || (floatPubkeyHex !== null && !hex64.test(floatPubkeyHex))) {
    throw new Error("public keys must be 64 hex characters");
  }
  const userHex = userPubkeyHex.toLowerCase();
  const serviceHex = servicePubkeyHex.toLowerCase();
  const floatHex = floatPubkeyHex === null ? null : floatPubkeyHex.toLowerCase();
  if (userHex === serviceHex) throw new Error("the user and service keys must differ");
  if (floatHex !== null && (floatHex === userHex || floatHex === serviceHex)) {
    throw new Error("the float key must differ from the user and service keys");
  }
  if (!Number.isSafeInteger(capSompi) || capSompi <= 0) throw new Error("the cap must be a positive amount");
  // A script public key as the introspection opcodes push it: big-endian version, then the script.
  const vault = Uint8Array.from([0x00, 0x00, ...hexToBytes(INFERENCE_VAULT_SCRIPT_HEX)]);
  const head = [OP_IF, ...pushData(hexToBytes(userHex)), OP_CHECKSIG, OP_ELSE, ...pushData(hexToBytes(serviceHex)), OP_CHECKSIGVERIFY];
  const body =
    floatHex === null
      ? [
          OP_TXINPUTCOUNT, ...pushNumber(1), OP_NUMEQUALVERIFY,
          OP_TXOUTPUTCOUNT, ...pushNumber(2), OP_NUMEQUALVERIFY,
          ...pushNumber(1), OP_TXOUTPUTSPK, ...pushData(vault), OP_EQUALVERIFY,
          OP_TXINPUTINDEX, OP_TXINPUTSPK, ...pushNumber(0), OP_TXOUTPUTSPK, OP_EQUALVERIFY,
          OP_TXINPUTINDEX, OP_TXINPUTAMOUNT, ...pushNumber(0), OP_TXOUTPUTAMOUNT, OP_SUB,
          ...pushNumber(capSompi), OP_LESSTHANOREQUAL,
        ]
      : (() => {
          const floatSpk = Uint8Array.from([0x00, 0x00, 0x20, ...hexToBytes(floatHex), OP_CHECKSIG]);
          return [
            OP_TXINPUTINDEX, ...pushNumber(0), OP_NUMEQUALVERIFY,
            OP_TXOUTPUTCOUNT, ...pushNumber(2), OP_NUMEQUALVERIFY,
            ...pushNumber(1), OP_TXOUTPUTSPK, ...pushData(vault), OP_EQUALVERIFY,
            ...pushNumber(0), OP_TXOUTPUTSPK, ...pushNumber(0), OP_TXINPUTSPK, OP_EQUAL,
            OP_IF,
            OP_TXINPUTCOUNT, ...pushNumber(1), OP_NUMEQUALVERIFY,
            ...pushNumber(0), OP_TXINPUTAMOUNT, ...pushNumber(0), OP_TXOUTPUTAMOUNT, OP_SUB,
            ...pushNumber(1), OP_TXOUTPUTAMOUNT, OP_SUB, ...pushNumber(MAX_REQUEST_FEE_SOMPI), OP_LESSTHANOREQUAL, OP_VERIFY,
            ...pushNumber(0), OP_TXINPUTAMOUNT, ...pushNumber(0), OP_TXOUTPUTAMOUNT, OP_SUB,
            ...pushNumber(capSompi), OP_LESSTHANOREQUAL,
            OP_ELSE,
            OP_TXINPUTCOUNT, ...pushNumber(2), OP_NUMEQUALVERIFY,
            ...pushNumber(1), OP_TXINPUTSPK, ...pushData(floatSpk), OP_EQUALVERIFY,
            ...pushNumber(0), OP_TXOUTPUTSPK, ...pushData(floatSpk), OP_EQUALVERIFY,
            ...pushNumber(0), OP_TXOUTPUTAMOUNT, ...pushNumber(1), OP_TXINPUTAMOUNT, OP_LESSTHANOREQUAL, OP_VERIFY,
            ...pushNumber(0), OP_TXINPUTAMOUNT, ...pushNumber(1), OP_TXINPUTAMOUNT, OP_ADD,
            ...pushNumber(0), OP_TXOUTPUTAMOUNT, OP_SUB, ...pushNumber(1), OP_TXOUTPUTAMOUNT, OP_SUB,
            ...pushNumber(MAX_REQUEST_FEE_SOMPI), OP_LESSTHANOREQUAL, OP_VERIFY,
            ...pushNumber(0), OP_TXINPUTAMOUNT, ...pushNumber(capSompi), OP_LESSTHANOREQUAL,
            OP_ENDIF,
          ];
        })();
  const script = Uint8Array.from([...head, ...body, OP_ENDIF]);
  const hash = blake2b(script, { dkLen: 32 });
  return {
    script: toHex(script),
    scriptPublicKey: toHex(buildP2SHScript(hash)),
    address: encodeKeryxAddress(ADDRESS_VERSION_SCRIPT_HASH, hash),
    capSompi,
    floatPubkey: floatHex,
  };
}

/**
 * Signs the terms of an account with the user's key: the service opens the account, or issues a
 * new API key for it, only against this signature. `timestamp` is in seconds.
 */
export function signDepositAuth(
  network: string,
  userPubkeyHex: string,
  capSompi: number,
  dailySompi: number,
  timestamp: number,
  privateKeyHex: string
): string {
  const text = `KeryxDepositAuthV1|${network}|${userPubkeyHex.toLowerCase()}|${capSompi}|${dailySompi}|${timestamp}`;
  return toHex(schnorr.sign(sha256(new TextEncoder().encode(text)), hexToBytes(privateKeyHex)));
}

/** Most deposit outputs one withdrawal spends: more would pass the network's mass limit. */
export const MAX_WITHDRAW_INPUTS = 50;

/**
 * Withdraws the largest confirmed deposit outputs, up to MAX_WITHDRAW_INPUTS, to `toAddress`,
 * signed on the user branch. `remaining` counts the confirmed outputs left for another withdrawal.
 */
export function buildWithdrawTx(
  deposit: Deposit,
  utxos: Utxo[],
  toAddress: string,
  privateKeyHex: string,
  feeSompi = MIN_TX_FEE_SOMPI
): { tx: SignedTx; totalIn: number; amount: number; remaining: number } {
  const confirmed = utxos
    .filter((u) => u.block_daa_score > 0 && u.script_public_key.toLowerCase() === deposit.scriptPublicKey)
    .sort((a, b) => b.amount_sompi - a.amount_sompi);
  const spendable = confirmed.slice(0, MAX_WITHDRAW_INPUTS);
  if (spendable.length === 0) throw new Error("The deposit holds no confirmed funds.");
  const totalIn = spendable.reduce((sum, u) => sum + u.amount_sompi, 0);
  if (!Number.isSafeInteger(totalIn)) throw new Error("deposit total outside the safe integer range");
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
    remaining: confirmed.length - spendable.length,
  };
}
