/**
 * PRQ-7: SSH keys that sign commits, and the signatures that they make (docs/cloud/signed-commits.md). Only the platform holds a
 * private half; the runner and the made-up Git servers read public ones and signatures.
 *
 * - A private half is read as people have it in a file: OpenSSH's own form
 *   (https://github.com/openssh/openssh-portable/blob/master/PROTOCOL.key) or PEM (PKCS#8, PKCS#1, SEC 1). One with a passphrase is
 *   refused: we would have to keep both.
 * - A signature is made as `ssh-keygen -Y sign` makes it
 *   (https://github.com/openssh/openssh-portable/blob/master/PROTOCOL.sshsig), in the namespace `git`, which Git and the Git servers ask
 *   for (https://git-scm.com/docs/git-config#Documentation/git-config.txt-gpgformat).
 *
 * The kinds are those that every Git server takes for signing: Ed25519, RSA from 2048 bits, and ECDSA on the three NIST curves. A key
 * on a device (`sk-…`) needs a finger for each signature, so nobody could work with it here.
 */
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign as signWith, verify as verifyWith, type JsonWebKeyInput, type KeyObject } from 'node:crypto';

export const SSH_KEY_KINDS = ['ssh-ed25519', 'ssh-rsa', 'ecdsa-sha2-nistp256', 'ecdsa-sha2-nistp384', 'ecdsa-sha2-nistp521'] as const;
export type SshKeyKind = (typeof SSH_KEY_KINDS)[number];

/** Git asks for this one; a signature for something else never counts for a commit. */
export const GIT_NAMESPACE = 'git';
export const RSA_MIN_BITS = 2048;
/** The largest that people have is one of RSA with 16384 bits. */
export const PRIVATE_KEY_MAX = 20_000;

/** Why a text is no key that can sign here. */
export const SSH_KEY_PROBLEMS = ['not_a_key', 'public_half', 'passphrase', 'putty', 'kind', 'too_short'] as const;
export type SshKeyProblem = (typeof SSH_KEY_PROBLEMS)[number];

export class SshKeyError extends Error {
  override readonly name = 'SshKeyError';
  constructor(readonly problem: SshKeyProblem) {
    super(`not a key that can sign: ${problem}`);
  }
}

export interface SshKeyPair {
  kind: SshKeyKind;
  privateKey: KeyObject;
  /** `ssh-ed25519 AAAA…`, without a comment. */
  publicKey: string;
}

const CURVES = {
  'ecdsa-sha2-nistp256': { name: 'nistp256', crv: 'P-256', bytes: 32, hash: 'sha256' },
  'ecdsa-sha2-nistp384': { name: 'nistp384', crv: 'P-384', bytes: 48, hash: 'sha384' },
  'ecdsa-sha2-nistp521': { name: 'nistp521', crv: 'P-521', bytes: 66, hash: 'sha512' },
} as const;
const isCurve = (kind: string): kind is keyof typeof CURVES => Object.hasOwn(CURVES, kind);

// ── the parts of SSH's wire form (RFC 4251, section 5) ───────────────────────

const uint32 = (n: number): Buffer => {
  const out = Buffer.alloc(4);
  out.writeUInt32BE(n);
  return out;
};
const string = (value: Uint8Array | string): Buffer => {
  const bytes = typeof value === 'string' ? Buffer.from(value) : value;
  return Buffer.concat([uint32(bytes.length), bytes]);
};
/** A positive number: without zeros in front, and with one where its first bit would make it negative. */
const mpint = (value: Uint8Array): Buffer => {
  let at = 0;
  while (at < value.length && value[at] === 0) at++;
  const short = value.subarray(at);
  return string(short.length > 0 && short[0]! & 0x80 ? Buffer.concat([Buffer.from([0]), short]) : short);
};

class Reader {
  private at = 0;
  constructor(private readonly bytes: Buffer) {}
  take(length: number): Buffer {
    if (length < 0 || this.at + length > this.bytes.length) throw new SshKeyError('not_a_key');
    const out = this.bytes.subarray(this.at, this.at + length);
    this.at += length;
    return out;
  }
  uint32 = (): number => this.take(4).readUInt32BE();
  string = (): Buffer => this.take(this.uint32());
  text = (): string => this.string().toString('latin1');
  get isAtEnd(): boolean {
    return this.at === this.bytes.length;
  }
}

const b64u = (bytes: Uint8Array): string => Buffer.from(bytes).toString('base64url');
const unb64u = (text: string | undefined): Buffer => Buffer.from(text ?? '', 'base64url');
/** As many bytes as a field of a key has. */
const padded = (bytes: Uint8Array, length: number): Buffer => {
  const short = Buffer.from(bytes).subarray(Math.max(0, bytes.length - length));
  return Buffer.concat([Buffer.alloc(length - short.length), short]);
};
const unsigned = (bytes: Buffer): Buffer => (bytes[0] === 0 ? bytes.subarray(1) : bytes);
const toBig = (bytes: Uint8Array): bigint => BigInt(`0x${Buffer.from(bytes).toString('hex') || '0'}`);
const fromBig = (n: bigint): Buffer => {
  const hex = n.toString(16);
  return Buffer.from(hex.length % 2 ? `0${hex}` : hex, 'hex');
};

// ── public halves ────────────────────────────────────────────────────────────

function blobOf(key: KeyObject): { kind: SshKeyKind; blob: Buffer } {
  const jwk = createPublicKey(key as never).export({ format: 'jwk' });
  if (jwk.kty === 'OKP' && jwk.crv === 'Ed25519') return { kind: 'ssh-ed25519', blob: Buffer.concat([string('ssh-ed25519'), string(unb64u(jwk.x))]) };
  if (jwk.kty === 'RSA') {
    const n = unb64u(jwk.n);
    if (toBig(n).toString(2).length < RSA_MIN_BITS) throw new SshKeyError('too_short');
    return { kind: 'ssh-rsa', blob: Buffer.concat([string('ssh-rsa'), mpint(unb64u(jwk.e)), mpint(n)]) };
  }
  for (const [kind, curve] of Object.entries(CURVES)) {
    if (jwk.kty === 'EC' && jwk.crv === curve.crv) {
      const point = Buffer.concat([Buffer.from([4]), padded(unb64u(jwk.x), curve.bytes), padded(unb64u(jwk.y), curve.bytes)]);
      return { kind: kind as SshKeyKind, blob: Buffer.concat([string(kind), string(curve.name), string(point)]) };
    }
  }
  throw new SshKeyError('kind');
}

function publicOf(blob: Buffer): { kind: SshKeyKind; key: KeyObject } {
  const from = new Reader(blob);
  const kind = from.text();
  let jwk: JsonWebKeyInput['key'];
  if (kind === 'ssh-ed25519') jwk = { kty: 'OKP', crv: 'Ed25519', x: b64u(from.string()) };
  else if (kind === 'ssh-rsa') {
    const e = unsigned(from.string());
    jwk = { kty: 'RSA', e: b64u(e), n: b64u(unsigned(from.string())) };
  } else if (isCurve(kind)) {
    const curve = CURVES[kind];
    const name = from.text();
    const point = from.string();
    if (name !== curve.name || point.length !== 1 + 2 * curve.bytes || point[0] !== 4) throw new SshKeyError('not_a_key');
    jwk = { kty: 'EC', crv: curve.crv, x: b64u(point.subarray(1, 1 + curve.bytes)), y: b64u(point.subarray(1 + curve.bytes)) };
  } else throw new SshKeyError(/^(?:ssh-|ecdsa-|sk-)/.test(kind) ? 'kind' : 'not_a_key');
  if (!from.isAtEnd) throw new SshKeyError('not_a_key');
  try {
    return { kind: kind as SshKeyKind, key: createPublicKey({ key: jwk, format: 'jwk' }) };
  } catch {
    throw new SshKeyError('not_a_key');
  }
}

const lineOf = ({ kind, blob }: { kind: SshKeyKind; blob: Uint8Array }): string => `${kind} ${Buffer.from(blob).toString('base64')}`;

/** A line as it stands in a `.pub` file, without its comment. Throws `SshKeyError`. */
export function readPublicKey(line: string): { kind: SshKeyKind; publicKey: string; blob: Buffer; key: KeyObject } {
  const [kind = '', encoded = ''] = line.trim().split(/\s+/);
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) throw new SshKeyError('not_a_key');
  const blob = Buffer.from(encoded, 'base64');
  const known = publicOf(blob);
  if (known.kind !== kind) throw new SshKeyError('not_a_key');
  return { ...known, publicKey: lineOf({ kind: known.kind, blob }), blob };
}

/** `SHA256:…`, as `ssh-keygen -l` and the pages of the Git servers show it. */
export const fingerprintOf = (publicKey: string): string => `SHA256:${createHash('sha256').update(readPublicKey(publicKey).blob).digest('base64').replace(/=+$/, '')}`;

// ── private halves ───────────────────────────────────────────────────────────

const pairOf = (privateKey: KeyObject): SshKeyPair => {
  const half = blobOf(privateKey);
  return { kind: half.kind, privateKey, publicKey: lineOf(half) };
};

export const makeSshKey = (): SshKeyPair => pairOf(generateKeyPairSync('ed25519').privateKey);

const OPENSSH = /-----BEGIN OPENSSH PRIVATE KEY-----([\s\S]*?)-----END OPENSSH PRIVATE KEY-----/; // gitleaks:allow: how such a file begins and ends, not a secret (OPS-05)
const PEM = /-----BEGIN ((?:RSA |EC |DSA |ENCRYPTED )?)PRIVATE KEY-----[\s\S]*?-----END \1PRIVATE KEY-----/;

/** A private half as people have it in a file. Throws `SshKeyError`. */
export function readPrivateKey(text: string): SshKeyPair {
  const own = OPENSSH.exec(text);
  if (own) return readOpenSsh(Buffer.from(own[1]!.replace(/\s+/g, ''), 'base64'));
  const pem = PEM.exec(text);
  if (pem) {
    if (pem[1] === 'ENCRYPTED ' || /^(?:Proc-Type: 4,ENCRYPTED|DEK-Info:)/m.test(pem[0])) throw new SshKeyError('passphrase');
    if (pem[1] === 'DSA ') throw new SshKeyError('kind');
    let key: KeyObject;
    try {
      key = createPrivateKey(pem[0].replace(/\r\n?/g, '\n'));
    } catch {
      throw new SshKeyError('not_a_key');
    }
    return pairOf(key);
  }
  if (/^PuTTY-User-Key-File-/m.test(text)) throw new SshKeyError('putty');
  if (/^\s*(?:ssh-|ecdsa-|sk-)[\w@.-]+ [A-Za-z0-9+/]{20,}/.test(text) || text.includes('BEGIN PUBLIC KEY') || text.includes('BEGIN SSH2 PUBLIC KEY')) throw new SshKeyError('public_half');
  throw new SshKeyError('not_a_key');
}

function readOpenSsh(bytes: Buffer): SshKeyPair {
  const file = new Reader(bytes);
  if (file.take(15).toString('latin1') !== 'openssh-key-v1\0') throw new SshKeyError('not_a_key');
  const cipher = file.text();
  const kdf = file.text();
  file.string();
  if (cipher !== 'none' || kdf !== 'none') throw new SshKeyError('passphrase');
  if (file.uint32() !== 1) throw new SshKeyError('not_a_key');
  const blob = file.string();
  const half = publicOf(blob);
  const secret = new Reader(file.string());
  if (secret.uint32() !== secret.uint32() || secret.text() !== half.kind) throw new SshKeyError('not_a_key');
  const pub = half.key.export({ format: 'jwk' });
  let jwk: JsonWebKeyInput['key'];
  if (half.kind === 'ssh-ed25519') {
    secret.string();
    // the seed, and the public half once more
    jwk = { ...pub, d: b64u(secret.string().subarray(0, 32)) };
  } else if (half.kind === 'ssh-rsa') {
    const [, , d, qi, p, q] = [secret.string(), secret.string(), secret.string(), secret.string(), secret.string(), secret.string()].map(unsigned) as [Buffer, Buffer, Buffer, Buffer, Buffer, Buffer];
    const [whole, one, two] = [toBig(d), toBig(p), toBig(q)];
    if (one < 2n || two < 2n) throw new SshKeyError('not_a_key');
    jwk = { ...pub, d: b64u(d), p: b64u(p), q: b64u(q), dp: b64u(fromBig(whole % (one - 1n))), dq: b64u(fromBig(whole % (two - 1n))), qi: b64u(qi) };
  } else {
    secret.string();
    secret.string();
    jwk = { ...pub, d: b64u(padded(unsigned(secret.string()), CURVES[half.kind].bytes)) };
  }
  let pair: SshKeyPair;
  try {
    pair = pairOf(createPrivateKey({ key: jwk, format: 'jwk' }));
  } catch (error) {
    throw error instanceof SshKeyError ? error : new SshKeyError('not_a_key');
  }
  // both halves belong together: a file can say anything
  if (pair.publicKey !== lineOf({ kind: half.kind, blob }) || !signs(pair)) throw new SshKeyError('not_a_key');
  return pair;
}

function signs(pair: SshKeyPair): boolean {
  try {
    return verifySshSignature(signSsh(pair, 'one key'), 'one key') !== null;
  } catch {
    return false;
  }
}

/** For keeping: PKCS#8, whatever it came as. */
export const privateBytes = (pair: Pick<SshKeyPair, 'privateKey'>): Uint8Array => new Uint8Array(pair.privateKey.export({ type: 'pkcs8', format: 'der' }));
export const pairFromBytes = (bytes: Uint8Array): SshKeyPair => pairOf(createPrivateKey({ key: Buffer.from(bytes), format: 'der', type: 'pkcs8' }));

// ── signatures ───────────────────────────────────────────────────────────────

const MAGIC = Buffer.from('SSHSIG');
const HASH = 'sha512';
const BEGIN = '-----BEGIN SSH SIGNATURE-----';
const END = '-----END SSH SIGNATURE-----';

/** What the key signs: the hash of the message, bound to what the signature is for. */
const statement = (message: Uint8Array | string, namespace: string, hash: string): Buffer =>
  Buffer.concat([MAGIC, string(namespace), string(''), string(hash), string(createHash(hash).update(message).digest())]);

/** `-----BEGIN SSH SIGNATURE-----` and so on, as `ssh-keygen -Y sign` writes it, with a line end at its end. */
export function signSsh(pair: SshKeyPair, message: Uint8Array | string, namespace: string = GIT_NAMESPACE): string {
  const said = statement(message, namespace, HASH);
  let signature: Buffer;
  if (pair.kind === 'ssh-ed25519') signature = Buffer.concat([string(pair.kind), string(signWith(null, said, pair.privateKey))]);
  else if (pair.kind === 'ssh-rsa') signature = Buffer.concat([string('rsa-sha2-512'), string(signWith('sha512', said, pair.privateKey))]);
  else {
    const curve = CURVES[pair.kind];
    const both = signWith(curve.hash, said, { key: pair.privateKey, dsaEncoding: 'ieee-p1363' });
    signature = Buffer.concat([string(pair.kind), string(Buffer.concat([mpint(both.subarray(0, curve.bytes)), mpint(both.subarray(curve.bytes))]))]);
  }
  const blob = Buffer.concat([MAGIC, uint32(1), string(readPublicKey(pair.publicKey).blob), string(namespace), string(''), string(HASH), string(signature)]);
  return `${BEGIN}\n${blob.toString('base64').replace(/.{70}(?=.)/g, '$&\n')}\n${END}\n`;
}

/** The public half whose signature of `message` this is; null: it is none, or for something else. */
export function verifySshSignature(armored: string, message: Uint8Array | string, namespace: string = GIT_NAMESPACE): { kind: SshKeyKind; publicKey: string } | null {
  const text = armored.trim();
  if (!text.startsWith(BEGIN) || !text.endsWith(END)) return null;
  try {
    const from = new Reader(Buffer.from(text.slice(BEGIN.length, -END.length).replace(/\s+/g, ''), 'base64'));
    if (!from.take(6).equals(MAGIC) || from.uint32() !== 1) return null;
    const blob = Buffer.from(from.string());
    const { kind, key } = publicOf(blob);
    if (from.text() !== namespace) return null;
    from.string();
    const hash = from.text();
    if (hash !== 'sha512' && hash !== 'sha256') return null;
    const signature = new Reader(from.string());
    if (!from.isAtEnd) return null;
    const how = signature.text();
    const bytes = signature.string();
    const said = statement(message, namespace, hash);
    let isGood: boolean;
    if (kind === 'ssh-ed25519') isGood = how === kind && verifyWith(null, said, key, bytes);
    else if (kind === 'ssh-rsa') isGood = (how === 'rsa-sha2-512' || how === 'rsa-sha2-256') && verifyWith(how.slice('rsa-sha2-'.length) === '512' ? 'sha512' : 'sha256', said, key, bytes);
    else {
      const curve = CURVES[kind];
      const numbers = new Reader(bytes);
      const both = Buffer.concat([padded(numbers.string(), curve.bytes), padded(numbers.string(), curve.bytes)]);
      isGood = how === kind && verifyWith(curve.hash, said, { key, dsaEncoding: 'ieee-p1363' }, both);
    }
    return isGood ? { kind, publicKey: lineOf({ kind, blob }) } : null;
  } catch {
    return null;
  }
}
