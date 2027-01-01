/**
 * What a credential looks like in a text (ART-23, #256): the rules `secret-check.ts` checks artifacts and documents with.
 * On their own, so that the web app can say at once what the server refuses (DSI-3: the card of an outside system's
 * sheet). A finding names its rule and line, never the matched text. Pure: no Node module.
 */

import { CREDENTIAL_CODE_RULES } from '../security-scan/credential-rules.ts';
import { withoutEscapes } from '../utils/markdown-escapes.ts';

/** A credential shape: its id (for logs), what it is (for people and agents), and how it looks. */
export interface ArtifactSecretRule {
  id: string;
  label: string;
  pattern: RegExp;
}

/** How the code scan's credential rules read in a refusal. */
const CODE_SCAN_LABELS: Readonly<Record<string, string>> = {
  'secret.aws-access-key': 'an AWS access key',
  'secret.aws-secret-key': 'an AWS secret access key',
  'secret.private-key': 'a private key block',
  'secret.api-token': 'an API token',
};

/**
 * Texts of up to some megabytes from anybody are read with these, by one thread for everybody, and a name such as `sk-` can stand in a run again and
 * again. So nothing looks further than 200 signs from a name: a made-up key has a digit long before (`apps/platform-api/src/http/__tests__/texts-from-outside.test.ts`).
 *
 * These are the shapes added to the code scan's (from CodingAgent `artifactSecretCheck.ts` and `core/secrets`, and those of the services a project works with).
 */
const ARTIFACT_ONLY_RULES: readonly ArtifactSecretRule[] = [
  // one whose head is longer holds its certificates, and is looked at from its first dot
  { id: 'secret.jwt', label: 'a JSON Web Token', pattern: /(?:\beyJ[A-Za-z0-9_-]{8,1000}\.|\.(?<=\beyJ[A-Za-z0-9_-]{1001,}\.))eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{16,}/ },
  // A token after "Bearer": long, and holding a digit, so "Bearer token" in prose is not one
  { id: 'secret.bearer-token', label: 'a bearer token', pattern: /\bBearer\s+(?=[A-Za-z0-9._~+/-]{0,200}\d)[A-Za-z0-9._~+/-]{20,}=*/ },
  // sk-test-…, sk-live-…, sk-svcacct-…: the key part holds a digit and a capital, so a CSS class
  // of the same shape (sk-circle-bounce-delay) is not taken for a key
  { id: 'secret.sk-key', label: 'an API secret key', pattern: /\bsk-[a-z]{2,12}-(?=[A-Za-z0-9_-]{0,200}\d)(?=[A-Za-z0-9_-]{0,200}[A-Z])[A-Za-z0-9_-]{20,}/ },
  { id: 'secret.stripe-key', label: 'a Stripe secret key', pattern: /\b[rs]k_(?:test|live)_[A-Za-z0-9]{16,}/ },
  { id: 'secret.stripe-webhook', label: 'a Stripe webhook secret', pattern: /\bwhsec_(?=[A-Za-z0-9+/]{0,200}\d)[A-Za-z0-9+/]{24,}/ },
  // the platform's own: a person's or a service's API token, a connected app's, a runner's, a feedback sender's secret key (its public one, `nfb_`, stands in pages)
  { id: 'secret.nexgile-token', label: 'a Nexgile token', pattern: /\b(?:ng(?:p|s|at|rt|ac)|nr[bs]|nf[sa])_(?=[A-Za-z0-9_-]{0,200}\d)[A-Za-z0-9_-]{40,}/ },
  // of the hosts and trackers a project can be connected to
  { id: 'secret.gitlab-token', label: 'a GitLab token', pattern: /\bgl(?:pat|dt|rt|cbt|ptt|ft|oas|soat|agent)-(?=[A-Za-z0-9_.-]{0,200}\d)[A-Za-z0-9_.-]{20,}/ },
  { id: 'secret.atlassian-token', label: 'an Atlassian token', pattern: /\bAT(?:ATT|CTT|BB|STT)(?=[A-Za-z0-9_=-]{0,200}\d)[A-Za-z0-9_=-]{24,}/ },
  { id: 'secret.github-fine-grained', label: 'a GitHub token', pattern: /\bgithub_pat_[A-Za-z0-9_]{40,}/ },
  { id: 'secret.slack-webhook', label: 'a Slack webhook URL', pattern: /hooks\.slack\.com\/services\/T[A-Z0-9]{6,}\/B[A-Z0-9]{6,}\/[A-Za-z0-9]{16,}/ },
];

/** Every rule an artifact is checked against, the code scan's first. */
export const ARTIFACT_SECRET_RULES: readonly ArtifactSecretRule[] = [
  ...CREDENTIAL_CODE_RULES
    .filter(rule => rule.id !== 'secret.hardcoded-password')
    .map(rule => ({ id: rule.id, label: CODE_SCAN_LABELS[rule.id] ?? rule.message.toLowerCase(), pattern: rule.pattern })),
  ...ARTIFACT_ONLY_RULES,
];

/** `scheme://user:password@host`: a credential when the password is not a placeholder. */
export const URL_USERINFO = /\b[a-z][a-z0-9+.-]{1,20}:\/\/[^\s:/@'"<>]{1,64}:([^\s@/'"<>]{1,128})@[^\s/'"<>]/gi;
export const PLACEHOLDER_PASSWORD = /^(?:password|passwd|pass|pwd|secret|changeme|example|test|user|username|x+|\*+|\.+|-+|_+)$|^[<{[$%].*|.*[>}\]]$/i;
export const URL_CREDENTIAL = { id: 'secret.url-credentials', label: 'a password in a connection string or URL' } as const;

/**
 * A line that names a password or a key and then says it, such as `password = …`, `API key: …` or a row of a table with the
 * two. The value is one run of at least 8 characters with a letter and a digit, so words about passwords ("Password:
 * required") are none. Only for files that somebody else wrote, where hiding one line too many costs little
 * (`maskSecretLines`): in what people write themselves it would refuse every example.
 */
export const NAMED_PASSWORD = { id: 'secret.named-password', label: 'a password or a key next to its name' } as const;
/** The name, which one of several it is, whose it is, and the sign or word before the value. */
const PASSWORD_NAME = [
  /(?:pass(?:word|wort|wd|phrase)|pwd|kennwort|mot de passe|contraseña|(?:client|api|secret|access)[ _-]?(?:key|secret)|(?:api|access|auth|authentication|refresh|session|bot|deploy|personal|service|registry|zugangs|zugriffs)[ _-]?token|密码|密碼|口令|(?:密|秘)[钥鑰]|令牌)/u,
  // which one of several, such as `password_1`, `DB_PASSWORD_PROD` and "Password 2"; not what is said about passwords (`password_policy`)
  /(?:[ _.-]?\d{1,3}(?![\p{L}\d])|[_.-](?!(?:policy|rules?|length|min|max|age|days|ttl|lifetime|expiry|expires|expiration|algorithm|hash|pattern|file|path|url|uri|id|type|version|label|hint)(?![\p{L}\d]))[\p{L}\d]{1,30}){0,4}/u,
  /(?:\s*[(（][^)）]{1,60}[)）]|\s(?:of|for|to|für|von|vom|der|des|du|de|pour|para)\s[^:=|]{1,60})?/u, // whose it is
  /["'`*_]{0,3}(?:\s{1,3}(?:is|now|ist|lautet|est|es|è))?\s*(?:[:=|：＝]|(?<=[密码碼令牌钥鑰]\s{0,3})[是为為])["'`*_\s“”]*/u,
];
/** One run of at least 8 characters with a letter and a digit. */
const PASSWORD_VALUE = /(?=[^\s|]{0,200}\p{L})(?=[^\s|]{0,200}\d)([^\s|"'`“”（，。；\p{Script=Han}]{8,128})/u; // a rule about passwords goes on in Chinese
const sourceOf = (...parts: RegExp[]) => parts.map((part) => part.source).join('');
const NAMED_PASSWORD_LINE = new RegExp(
  sourceOf(
    /^.{0,200}?/u, // what stands before the name: a bullet, a user, the first words or letters of the name (`dbPassword`, `Adminpasswort`, 数据库密码)
    ...PASSWORD_NAME,
    PASSWORD_VALUE,
    /["'`*_“”]{0,3}[.,;。，；]?(?:\s*[(（][^)）]{0,80}[)）])?[\s|]*$/u,
  ),
  'iu',
);
/** The same with words after it: "signs in with the password: … and calls". */
const NAMED_PASSWORD_WITHIN = new RegExp(sourceOf(...PASSWORD_NAME, PASSWORD_VALUE), 'giu');
/**
 * Before more words a value must look made up: letters and digits that take turns three times, or a sign that no word has
 * ("!" is one inside it, and at its end when the sentence goes on). "SHA256-hashed" and "8-character" are words, and so may
 * "Winter2026" be.
 */
const looksMadeUp = (value: string, after: string) => {
  if (/^[^@\s]+@[\w-]+(?:\.[\w-]+)+$/.test(value)) return false; // an address
  const inside = /^["'`*_”]{0,3}\s+\p{Ll}/u.test(after) ? value : value.replace(/[.,;:!?)]+$/, '');
  return /[!#$%&?+~^@]/.test(inside) || (value.match(/\p{L}(?=[^\p{L}\d]*\d)|\d(?=[^\p{L}\d]*\p{L})/gu)?.length ?? 0) >= 3;
};
/** Not a secret: an example, a place to fill in, a variable, a call or an address. */
const NO_VALUE = /^(?:[<{[$%]|https?:|change-?me|example|your[-_]|xxx)|[>}\])]$|\$\{|\benv\b/i;

const isValue = (value: string) => !NO_VALUE.test(value) && !PLACEHOLDER_PASSWORD.test(value);

/** The lines (from 1) that say a password or a key next to its name. */
export function namedPasswordLines(lines: readonly string[]): number[] {
  return lines.flatMap((written, i) => {
    const line = withoutEscapes(written);
    const whole = line.length > 300 ? undefined : NAMED_PASSWORD_LINE.exec(line)?.[1];
    const said = whole !== undefined && isValue(whole);
    const within = () =>
      [...line.matchAll(NAMED_PASSWORD_WITHIN)].some((m) => isValue(m[1]!) && looksMadeUp(m[1]!, line.slice(m.index + m[0].length, m.index + m[0].length + 8)));
    return said || within() ? [i + 1] : [];
  });
}

/** A password's name, the word or sign that gives it a value, and the value. For comparing only, so "The admin password is …" counts too. */
const PASSWORD_SAID =
  /(?:pass(?:word|wort|code|phrase|wd)|pwd|kennwort|mot de passe|contraseña|(?:api|access|client|secret)[ _-]?(?:key|token|secret)|token|secret)["'`*_]{0,3}(?:\s{1,3}(?:is|now|ist|lautet|est|es|è)\s{0,3}[:=]?|\s{0,3}[:=])[\s"'`*_“”„«]{0,6}([^\s"'`“”„«»]{6,128})/giu;

/**
 * The passwords and keys that a text says, to find them again in another one: never show or log them. Not a rule about passwords ("is
 * required", "is 8-character"), not a place to fill in and not an address.
 */
export function passwordsSaidIn(text: string): string[] {
  const values = [...text.matchAll(PASSWORD_SAID)].map((m) => m[1]!.replace(/[*_.,;:!?)\]]{1,20}$/, ''));
  return [...new Set(values)].filter((v) => v.length >= 6 && isValue(v) && /\p{L}/u.test(v) && /[\d!#$%&+~^@]/.test(v) && !/^\d{1,4}-?\p{L}{1,40}$/u.test(v));
}

function lineAt(text: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index; i++) if (text.charCodeAt(i) === 10) line++;
  return line;
}

/**
 * Each rule that matches, once, at its first line (from 1): the text as it is, not what its `data:` URIs hold. It is looked at
 * as Markdown is read too: made Markdown, `ghp_…` of a ticket or a Word file is `ghp\_…`.
 */
export function credentialsInText(text: string): Array<{ rule: string; label: string; line: number }> {
  const found = credentialsAsWritten(text);
  const read = withoutEscapes(text);
  return read === text ? found : [...found, ...credentialsAsWritten(read).filter(more => !found.some(f => f.rule === more.rule))];
}

function credentialsAsWritten(text: string): Array<{ rule: string; label: string; line: number }> {
  const found: Array<{ rule: string; label: string; line: number }> = [];
  for (const rule of ARTIFACT_SECRET_RULES) {
    const match = rule.pattern.exec(text);
    if (match) found.push({ rule: rule.id, label: rule.label, line: lineAt(text, match.index) });
  }
  for (const match of text.matchAll(URL_USERINFO)) {
    if (!PLACEHOLDER_PASSWORD.test(match[1] ?? '')) {
      found.push({ rule: URL_CREDENTIAL.id, label: URL_CREDENTIAL.label, line: lineAt(text, match.index) });
      break;
    }
  }
  return found;
}

/**
 * The same with the lines that say a password next to its name, for a text that is about signing in and never holds an
 * example: the sheet of an outside system (`integration`), where a person writes `sign_in: coral, password: …`.
 */
export function credentialsInSheet(text: string): Array<{ rule: string; label: string; line: number }> {
  return [...credentialsInText(text), ...namedPasswordLines(text.split(/\r?\n/)).map(line => ({ rule: NAMED_PASSWORD.id, label: NAMED_PASSWORD.label, line }))];
}

/** A finding with every line it covers, both from 1. */
export interface CredentialLines {
  rule: string;
  from: number;
  to: number;
}

const KEY_BEGIN = /-----BEGIN [A-Z ]*PRIVATE KEY(?: BLOCK)?-----/;
const KEY_END = /-----END [A-Z ]*PRIVATE KEY(?: BLOCK)?-----/;
const KEY_LETTERS = /^[A-Za-z0-9+/=\\]{16,}$/;
const KEY_LAST_LETTERS = /^[A-Za-z0-9+/]{0,64}={1,2}$/;
const KEY_HEADER = /^(?:Proc-Type|DEK-Info|Version|Comment|Hash): /;
const AROUND_BEFORE = /[\s>|*+-]/;
const AROUND_AFTER = /[\s|\\]/;

/**
 * A line of a key: its letters without a word between them, as a quote, a list item or a table's cell too; or a header such as `Proc-Type: 4,ENCRYPTED`.
 * A `+` and a backslash stand around a line and in it. Counted from both ends, because one pattern for all three parts tries every way to share them out.
 */
function isKeyLine(line: string): boolean {
  let from = 0;
  while (from < line.length && AROUND_BEFORE.test(line[from]!)) from++;
  let to = line.length;
  while (to > from && AROUND_AFTER.test(line[to - 1]!)) to--;
  if (KEY_HEADER.test(line.slice(from, from + 20))) return true;
  let first = from;
  while (first > 0 && line[first - 1] === '+') first--;
  let last = to;
  while (line[last] === '\\') last++;
  return KEY_LETTERS.test(line.slice(first, last)) || (line[first] !== '=' && KEY_LAST_LETTERS.test(line.slice(from, to)));
}

/** The line where the private key ends that begins at `from` (indexes of `lines`): at its END line, or without one where its lines stop. */
function endOfKey(lines: readonly string[], from: number): number {
  for (let i = from; i < lines.length && (i === from || !KEY_BEGIN.test(lines[i]!)); i++) if (KEY_END.test(lines[i]!)) return i;
  let last = from;
  for (let i = from + 1; i < lines.length && (lines[i]!.trim() === '' || isKeyLine(lines[i]!)); i++) if (lines[i]!.trim() !== '') last = i;
  return last;
}

/**
 * The first line of a private key that ends at `end` and began in another text (the page before); null when none of its
 * lines is here, and when it began here: then it is an example too short to be a key.
 */
function startOfKey(lines: readonly string[], end: number): number | null {
  let first: number | null = null;
  let i = end - 1;
  for (; i >= 0 && (lines[i]!.trim() === '' || isKeyLine(lines[i]!)); i--) if (lines[i]!.trim() !== '') first = i;
  return i >= 0 && KEY_BEGIN.test(lines[i]!) ? null : first;
}

/**
 * Every credential in a text with all its lines, in their order: what `credentialsInText` finds, each time it is there.
 * A private key covers its lines to the last one, since its first line alone is not the secret; one that began in another
 * text (a file can be read page by page) covers the lines before its END line.
 */
export function credentialLines(text: string): CredentialLines[] {
  const found = linesAsWritten(text);
  const read = withoutEscapes(text);
  if (read !== text) {
    const isIn = linesOf(found);
    found.push(...linesAsWritten(read).filter(more => !isIn(more.rule, more.from, more.to)));
  }
  return found.sort((a, b) => a.from - b.from || a.to - b.to);
}

/** Whether one of these finds of the same rule holds these lines. Each rule's stand in the order of their first line, so that nobody looks through all of them for each. */
function linesOf(found: readonly CredentialLines[]): (rule: string, from: number, to: number) => boolean {
  const byRule = new Map<string, Array<{ from: number; furthest: number }>>();
  for (const { rule, from, to } of found.toSorted((a, b) => a.from - b.from)) {
    const before = byRule.get(rule) ?? [];
    if (before.length === 0) byRule.set(rule, before);
    before.push({ from, furthest: Math.max(to, before.at(-1)?.furthest ?? 0) });
  }
  return (rule, from, to) => {
    const those = byRule.get(rule) ?? [];
    let [low, high] = [0, those.length];
    while (low < high) {
      const middle = (low + high) >> 1;
      if (those[middle]!.from <= from) low = middle + 1;
      else high = middle;
    }
    return low > 0 && those[low - 1]!.furthest >= to;
  };
}

function linesAsWritten(text: string): CredentialLines[] {
  const starts = [0];
  for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) starts.push(i + 1);
  const lineOf = (index: number): number => {
    let [low, high] = [0, starts.length - 1];
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (starts[middle]! <= index) low = middle;
      else high = middle - 1;
    }
    return low;
  };
  let lines: string[] | null = null;
  const found: CredentialLines[] = [];
  const add = (rule: string, match: RegExpMatchArray) => {
    const from = lineOf(match.index!);
    const last = found.at(-1);
    // one more that begins in the same line ends where that one does
    const to = rule === 'secret.private-key' ? (last?.rule === rule && last.from === from + 1 ? last.to - 1 : endOfKey((lines ??= text.split('\n')), from)) : lineOf(match.index! + Math.max(match[0].length - 1, 0));
    found.push({ rule, from: from + 1, to: to + 1 });
  };
  for (const { id, pattern } of ARTIFACT_SECRET_RULES) {
    for (const match of text.matchAll(new RegExp(pattern.source, `${pattern.flags.replace('g', '')}g`))) add(id, match);
  }
  if (KEY_END.test(text)) {
    lines ??= text.split('\n');
    const isIn = linesOf(found.filter(c => c.rule === 'secret.private-key'));
    for (const [i, line] of lines.entries()) {
      if (!KEY_END.test(line) || isIn('secret.private-key', i + 1, i + 1)) continue;
      const from = startOfKey(lines, i);
      if (from !== null) found.push({ rule: 'secret.private-key', from: from + 1, to: i + 1 });
    }
  }
  for (const match of text.matchAll(URL_USERINFO)) if (!PLACEHOLDER_PASSWORD.test(match[1] ?? '')) add(URL_CREDENTIAL.id, match);
  return found;
}

/** A run of letters and digits as long as a key's. */
const LONG_RUN = /[A-Za-z0-9]{16,}/g;

/**
 * SCP-13: whether a text holds a run of at least 16 letters and digits that take turns at least four times, as the keys of
 * most services do. It finds a key whose shape no rule knows, and a commit or a checksum too, so it is only for a text
 * that needs none of them.
 */
export function holdsMixedRun(text: string): boolean {
  return (text.match(LONG_RUN) ?? []).some(run => (run.match(/[A-Za-z](?=[0-9])|[0-9](?=[A-Za-z])/g)?.length ?? 0) >= 4);
}

/** What stands in the place of a line with a secret (DRD-9). */
export const HIDDEN_SECRET_LINE = '[line hidden: looks like a secret]';

/** What a rule looks for, in words ("an AWS access key"); the rule itself when it is not known. */
export function secretLabel(rule: string): string {
  if (rule === URL_CREDENTIAL.id) return URL_CREDENTIAL.label;
  if (rule === NAMED_PASSWORD.id) return NAMED_PASSWORD.label;
  return ARTIFACT_SECRET_RULES.find(r => r.id === rule)?.label ?? rule;
}
