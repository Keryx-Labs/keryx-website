/**
 * Release of the key of a private request to the miners drawn to answer it.
 * Byte-for-byte mirror of keryx-node `inference/src/key_release.rs`.
 */

import { secp256k1 } from "@noble/curves/secp256k1.js";
import { sha256 } from "@noble/hashes/sha2.js";

const Point = secp256k1.Point;
type Point = InstanceType<typeof Point>;
const ORDER = Point.Fn.ORDER;

const MAX_RELEASED_KEYS = 128;
/** First part index of the releases: this plus the draw round. */
const KEY_RELEASE_PART_INDEX = 0x80;

const utf8 = (s: string) => new TextEncoder().encode(s);
const DOMAIN_BASE = utf8("KeryxKeyReleaseV1/base");
const DOMAIN_STATEMENT = utf8("KeryxKeyReleaseV1/statement");
const DOMAIN_WEIGHT = utf8("KeryxKeyReleaseV1/weight");
const DOMAIN_CHALLENGE = utf8("KeryxKeyReleaseV1/challenge");
const DOMAIN_NONCE = utf8("KeryxKeyReleaseV1/nonce");
const DOMAIN_OWNER = utf8("KeryxKeyReleaseV1/owner");

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

function u32le(value: number): Uint8Array {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, value, true);
  return out;
}

const toScalar = (bytes: Uint8Array) => BigInt("0x" + Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join(""));

function scalarBytes(value: bigint): Uint8Array {
  const hex = value.toString(16).padStart(64, "0");
  return Uint8Array.from({ length: 32 }, (_, i) => parseInt(hex.slice(2 * i, 2 * i + 2), 16));
}

function digest(domain: Uint8Array, ...parts: Uint8Array[]): Uint8Array {
  return sha256(concat(...[domain, ...parts].flatMap((p) => [u32le(p.length), p])));
}

function scalar(domain: Uint8Array, ...parts: Uint8Array[]): bigint {
  const s = toScalar(digest(domain, ...parts));
  if (s === 0n || s >= ORDER) throw new Error("invalid scalar");
  return s;
}

const lift = (xOnly: Uint8Array): Point => Point.fromBytes(concat(new Uint8Array([0x02]), xOnly));

let base: Point | null = null;
function basePoint(): Point {
  for (let i = 0; base === null; i++) {
    try {
      base = lift(digest(DOMAIN_BASE, u32le(i))).negate();
    } catch { /* not an x coordinate */ }
  }
  return base;
}

const proofOf = (nonce: bigint, challenge: bigint, secret: bigint) =>
  concat(scalarBytes(challenge), scalarBytes((nonce + challenge * secret) % ORDER));

/** `C0 = K + e*R0`, compressed: what a request commits its key point to. */
export function keyCommitment(key: Uint8Array, e: Uint8Array): Uint8Array {
  return Point.fromBytes(key).add(basePoint().multiply(toScalar(e))).toBytes(true);
}

/** Proof that the requester knows `e`, bound to `context`. */
export function proveOwner(e: Uint8Array, commitment: Uint8Array, context: Uint8Array): Uint8Array {
  const statement = digest(DOMAIN_OWNER, secp256k1.getPublicKey(e, true), commitment, context);
  const nonce = scalar(DOMAIN_NONCE, e, statement);
  const challenge = scalar(DOMAIN_CHALLENGE, statement, Point.BASE.multiply(nonce).toBytes(true));
  return proofOf(nonce, challenge, toScalar(e));
}

/**
 * AiRequestPart payload releasing the key point `key` of request `txid` to the `escrows` drawn in
 * `round` (x-only keys, strictly ascending).
 */
export function keyReleasePayload(key: Uint8Array, e: Uint8Array, txid: Uint8Array, round: number, escrows: Uint8Array[]): Uint8Array {
  if (txid.length !== 32 || !Number.isInteger(round) || round < 1 || round >= KEY_RELEASE_PART_INDEX) throw new Error("bad release context");
  return concat(txid, new Uint8Array([KEY_RELEASE_PART_INDEX | round]), releaseBytes(key, e, txid, round, escrows));
}

/** Bytes of a release to `n` keys inside a request. */
export const firstReleaseLen = (n: number) => 1 + n * (32 + 33) + 64;

/** Release a request carries itself to the miners it names, bound to its owner proof. */
export function firstRelease(key: Uint8Array, e: Uint8Array, ownerProof: Uint8Array, escrows: Uint8Array[]): Uint8Array {
  return releaseBytes(key, e, sha256(ownerProof), 0, escrows);
}

/** `n ‖ n × (escrow ‖ point) ‖ proof`. */
function releaseBytes(key: Uint8Array, e: Uint8Array, txid: Uint8Array, round: number, escrows: Uint8Array[]): Uint8Array {
  if (escrows.length === 0 || escrows.length > MAX_RELEASED_KEYS) throw new Error(`bad number of drawn keys: ${escrows.length}`);
  const secret = toScalar(e);
  const keyPoint = Point.fromBytes(key);
  const commitment = Point.fromBytes(keyCommitment(key, e));
  const points = escrows.map((escrow) => keyPoint.add(lift(escrow).multiply(secret)));
  const entries = escrows.map((escrow, i) => concat(escrow, points[i].toBytes(true)));
  const statement = digest(
    DOMAIN_STATEMENT, txid, new Uint8Array([round]), secp256k1.getPublicKey(e, true), commitment.toBytes(true), sha256(concat(...entries))
  );
  const sum = escrows
    .map((escrow, i) => lift(escrow).subtract(basePoint()).multiply(scalar(DOMAIN_WEIGHT, statement, u32le(i))))
    .reduce((a, b) => a.add(b));
  const nonce = scalar(DOMAIN_NONCE, e, statement);
  const challenge = scalar(
    DOMAIN_CHALLENGE, statement, Point.BASE.multiply(nonce).toBytes(true), sum.multiply(nonce).toBytes(true)
  );
  return concat(new Uint8Array([escrows.length]), ...entries, proofOf(nonce, challenge, secret));
}
