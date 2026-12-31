/**
 * PRQ-7: a commit as Git writes it before it is signed, and what a signature does to it. The runner and the platform read the text
 * that a command asks a signature for: what is no commit, or names somebody else as the one who committed, is never signed
 * (docs/cloud/signed-commits.md). The form: https://git-scm.com/docs/gitformat-signature and `git cat-file commit <id>`.
 */
import { createHash } from 'node:crypto';

/** The longest text of a commit that gets a signature. Git itself has no limit; nobody writes a message of this length. */
export const COMMIT_TEXT_MAX = 1024 * 1024;

export interface CommitPerson {
  name: string;
  email: string;
}

export interface CommitText {
  tree: string;
  parents: string[];
  author: CommitPerson;
  committer: CommitPerson;
  /** The signature that it has, without what Git puts before its lines. */
  signature: string | null;
}

const ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const PERSON = /^([^<>\n]*?) ?<([^<>\n]*)> \d{1,15} [+-]\d{4}$/;
/** The names under which Git keeps a signature, by the kind of the repository's ids. */
const SIGNATURES = ['gpgsig', 'gpgsig-sha256'];

const personOf = (value: string | undefined): CommitPerson | null => {
  const found = PERSON.exec(value ?? '');
  return found && { name: Buffer.from(found[1]!, 'latin1').toString('utf8'), email: Buffer.from(found[2]!, 'latin1').toString('utf8') };
};

/** Null: this is no commit as Git writes one. */
export function readCommit(bytes: Uint8Array): CommitText | null {
  // the name of the encoding stands in the commit; the lines before the message are read byte by byte
  const text = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('latin1');
  const end = text.indexOf('\n\n');
  if (end < 0 || text.includes('\0')) return null;
  const headers: Array<[name: string, value: string]> = [];
  for (const line of text.slice(0, end).split('\n')) {
    if (line.startsWith(' ')) {
      const last = headers.at(-1);
      if (!last) return null;
      last[1] += `\n${line.slice(1)}`;
      continue;
    }
    const at = line.indexOf(' ');
    if (at < 1) return null;
    headers.push([line.slice(0, at), line.slice(at + 1)]);
  }
  const [first, ...rest] = headers;
  if (first?.[0] !== 'tree' || !ID.test(first[1])) return null;
  const parents: string[] = [];
  while (rest[0]?.[0] === 'parent') parents.push(rest.shift()![1]);
  const author = rest[0]?.[0] === 'author' ? personOf(rest.shift()![1]) : null;
  const committer = rest[0]?.[0] === 'committer' ? personOf(rest.shift()![1]) : null;
  if (!author || !committer || !parents.every((id) => ID.test(id) && id.length === first[1].length)) return null;
  // each of these once, and at its place: a program that reads the last one must not find another
  if (rest.some(([name]) => ['tree', 'parent', 'author', 'committer'].includes(name))) return null;
  const signatures = rest.filter(([name]) => SIGNATURES.includes(name));
  if (signatures.length > 1) return null;
  return { tree: first[1], parents, author, committer, signature: signatures[0]?.[1] ?? null };
}

/** The commit with its signature, as Git puts it in: the last line before the message. */
export function withSignature(bytes: Uint8Array, armored: string): Buffer {
  const text = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const at = text.indexOf('\n\n') + 1;
  const name = /^tree [0-9a-f]{64}\n/.test(text.toString('latin1', 0, 80)) ? SIGNATURES[1] : SIGNATURES[0];
  return Buffer.concat([text.subarray(0, at), Buffer.from(`${name} ${armored.trimEnd().replaceAll('\n', '\n ')}\n`), text.subarray(at)]);
}

/** What was signed: the commit without its signature. */
export function withoutSignature(bytes: Uint8Array): Buffer {
  const text = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('latin1');
  const end = text.indexOf('\n\n') + 1;
  return Buffer.from(text.slice(0, end).replace(/^gpgsig(?:-sha256)? .*\n(?: .*\n)*/m, '') + text.slice(end), 'latin1');
}

export const commitIdOf = (bytes: Uint8Array, kind: 'sha1' | 'sha256' = 'sha1'): string => createHash(kind).update(`commit ${bytes.byteLength}\0`).update(bytes).digest('hex');
