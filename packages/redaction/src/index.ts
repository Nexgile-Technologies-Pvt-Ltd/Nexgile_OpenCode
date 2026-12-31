/**
 * Secret Redaction Utilities
 *
 * Single source of truth for scrubbing credentials out of anything that
 * leaves the process boundary as diagnostics: Sentry events, debug logs,
 * audit trails. Previously this logic existed only as two hand-drifting
 * copies inside the Sentry beforeSend hooks (main + renderer).
 *
 * Semantics intentionally match the historical beforeSend behavior:
 * key-NAME based matching (a key containing token/key/secret/... is
 * redacted), not value-pattern matching.
 */

export const REDACTED_VALUE = '[REDACTED]';

/**
 * Header names whose values must never appear in logs/reports.
 * Compared case-insensitively.
 */
export const SENSITIVE_HEADER_NAMES = [
  'authorization',
  'proxy-authorization',
  'cookie',
  'set-cookie',
  'x-api-key',
  'x-csrf-token',
  'x-gitlab-token',
  'x-hub-signature-256',
] as const;

const SENSITIVE_HEADER_SET = new Set<string>(SENSITIVE_HEADER_NAMES);

/**
 * Key-name heuristic for object scrubbing. Deliberately broad (matches
 * "monkey" via "key", "author" via "auth") — over-redacting diagnostics is
 * cheap, leaking a credential is not.
 */
const SENSITIVE_KEY_PATTERN = /token|key|secret|password|credential|auth|cookie/i;

/** True when a key name looks credential-bearing. */
export function isSensitiveKeyName(key: string): boolean {
  return SENSITIVE_KEY_PATTERN.test(key);
}

/**
 * Return a copy of a headers record with sensitive header VALUES replaced.
 * Non-sensitive headers pass through untouched. Key casing is preserved.
 */
export function redactSensitiveHeaders<T>(headers: Record<string, T>): Record<string, T | string> {
  const result: Record<string, T | string> = {};
  for (const [name, value] of Object.entries(headers)) {
    result[name] = SENSITIVE_HEADER_SET.has(name.toLowerCase()) ? REDACTED_VALUE : value;
  }
  return result;
}

/**
 * Mutate a headers-shaped record in place, redacting sensitive values.
 * Matches the Sentry beforeSend call shape (event.request.headers).
 */
export function redactSensitiveHeadersInPlace(headers: Record<string, unknown>): void {
  for (const name of Object.keys(headers)) {
    if (SENSITIVE_HEADER_SET.has(name.toLowerCase()) && headers[name] !== undefined) {
      headers[name] = REDACTED_VALUE;
    }
  }
}

/**
 * Mutate a flat data record in place, redacting values whose KEY matches the
 * sensitive-name heuristic. Matches the historical Sentry breadcrumb scrub.
 */
export function redactSensitiveKeysInPlace(data: Record<string, unknown>): void {
  for (const key of Object.keys(data)) {
    if (isSensitiveKeyName(key)) {
      data[key] = REDACTED_VALUE;
    }
  }
}

/**
 * Loggable form of a request URL: origin + path, with every query VALUE
 * replaced (names kept for debuggability). Query strings are a credential
 * channel for query-auth APIs (`?api_key=…`, `?access_token=…`), and origin
 * drops userinfo (`user:pass@host`) and the fragment for free. Unparseable
 * input yields a fixed placeholder — never the raw string, which is exactly
 * the case where we cannot tell what it contains.
 */
export function redactUrlForLog(url: string): string {
  try {
    const parsed = new URL(url);
    const names = [...new Set(parsed.searchParams.keys())];
    const query = names.length > 0 ? `?${names.map((n) => `${n}=${REDACTED_VALUE}`).join('&')}` : '';
    return `${parsed.origin}${parsed.pathname}${query}`;
  } catch {
    return '[unparseable-url]';
  }
}

const MAX_REDACTION_DEPTH = 8;

/**
 * Deep-copy a JSON-ish value, replacing every value whose key matches the
 * sensitive-name heuristic. Cycle-safe (cycles become '[Circular]') and
 * depth-capped. Use for audit-log payloads and error reports that embed
 * caller-provided objects.
 */
export function redactSensitiveValues<T>(value: T): T {
  return copyRedacted(value, (text) => text);
}

/**
 * The same for content that goes to somebody else (an audit file, a collector): credentials inside every other text of
 * the value are replaced as well, as {@link redactSecretsInText} does. `{ command: 'curl -H "Authorization: …"' }` has
 * a credential and no key that says so.
 */
export function redactContent<T>(value: T): T {
  return copyRedacted(value, redactSecretsInText);
}

function copyRedacted<T>(value: T, ofText: (text: string) => string): T {
  // Tracks ANCESTORS of the current node, not everything ever visited: a node
  // is a cycle only when it appears on its own path. A permanent visited-set
  // would also flag diamonds (one object referenced from two keys) as
  // '[Circular]' and silently drop real data from audit payloads.
  const ancestors = new WeakSet<object>();

  const walk = (node: unknown, depth: number): unknown => {
    if (typeof node === 'string') return ofText(node);
    if (node === null || typeof node !== 'object') return node;
    if (depth >= MAX_REDACTION_DEPTH) return '[MaxDepth]';
    if (ancestors.has(node)) return '[Circular]';
    ancestors.add(node);

    try {
      if (Array.isArray(node)) {
        return node.map((item) => walk(item, depth + 1));
      }

      const result: Record<string, unknown> = {};
      for (const [key, entry] of Object.entries(node)) {
        result[key] = isSensitiveKeyName(key) ? REDACTED_VALUE : walk(entry, depth + 1);
      }
      return result;
    } finally {
      ancestors.delete(node);
    }
  };

  return walk(value, 0) as T;
}

/** What stands for a masked value: its line breaks stay, so whatever follows it stays on its own line. */
export const maskKeepingLines = (value: string): string => REDACTED_VALUE + (value.match(/\r?\n/g)?.join('') ?? '');

// ── settings, markup and connection strings (CIX-2) ─────────────────────────

/** A double quote inside an XML attribute. */
const QUOTE_ENTITY = '&(?:quot|#0{0,4}34|#x0{0,4}22);';
/** What holds a credential, as the last word of a name: `DbPassword`, `client-secret`, `x:ApiKey`. */
const CREDENTIAL_WORD =
  'password|passwd|pwd|secret|token|api[-_ ]?key|access[-_ ]?key|account[-_ ]?key|secret[-_ ]?key|private[-_ ]?key|encryption[-_ ]?key|validationkey|decryptionkey';
/**
 * One credential of a connection string: its key, then a value in quotes (a doubled quote stands for one) or up to the
 * next `;`. A quote inside a value that has none at its start belongs to it, unless it ends the string.
 */
const CONNECTION_CREDENTIAL_RE = new RegExp(
  String.raw`((?:${CREDENTIAL_WORD}|sharedaccesssignature)\s{0,20}=\s{0,20})`
  + String.raw`(?:${QUOTE_ENTITY}(?:(?!${QUOTE_ENTITY})[^]|${QUOTE_ENTITY}${QUOTE_ENTITY})*(?:${QUOTE_ENTITY}|$)|"(?:[^"]|"")*(?:"|$)|'(?:[^']|'')*(?:'|$)`
  + String.raw`|(?:(?!${QUOTE_ENTITY}\s*(?:;|$))(?:&#?\w{1,8};|[^;]))+)`,
  'gi',
);

/** A connection string with its passwords and keys masked; server, database and user stay. */
const maskConnectionString = (value: string): string => value.replace(CONNECTION_CREDENTIAL_RE, (all, key: string) => key + maskKeepingLines(all.slice(key.length)));

/** Settings named for a credential: `SmtpPassword`, `Password.Prod`, `ApiKey2`. */
const CREDENTIAL_NAME_RE = new RegExp(
  String.raw`(?:${CREDENTIAL_WORD})(?:[\s._:-]?(?:\d{1,4}|prod(?:uction)?|live|staging|uat|qa|test|dev(?:elopment)?|local|default|primary|secondary|old|new))?$`,
  'i',
);
/** A name that speaks of one elsewhere (`PasswordMinLength`, `SecretForFtp`), and the values that are then a rule, not a secret. */
const CREDENTIAL_IN_NAME_RE = /password|passwd|pwd|secret/i;
const PLAIN_VALUE_RE = /^(?:[\d.,:\s-]{1,20}|[a-z]+)$/i;
/** `StripeKey`, but not `SortKey`: only with a value that nobody would type. */
const KEY_NAME_RE = /key$/i;
const RANDOM_VALUE_RE = /^(?=.*\d)(?=.*[a-z])\S{16,}$/i;
/**
 * How long a credential has to be, not one: `SHORTEST_PASSWORD = 10`, `minPassword: 8` (#2284: an agent that read the code could not
 * say from how many letters on a password is good, and asked a person). Only a number of up to three digits.
 */
const SIZE_BEFORE_CREDENTIAL = '(?<![a-z])(?:shortest|longest|min(?:imum|imal)?|max(?:imum|imal)?)[_-]?(?:password|passwd|secret|token|api[_-]?key)';
const SIZE_NAME_RE = new RegExp(`${SIZE_BEFORE_CREDENTIAL}$`, 'i');
const SIZE_VALUE_RE = /^\s{0,20}\d{1,3}\s{0,20}$/;
/**
 * A value that a page puts in when it is shown: `value="${url.searchParams.get('token') ?? ''}"`, `value="{{ csrf_token }}"`. A text
 * inside it counts as a value, unless it is empty or names what is read (`get('token')`, `Form["pwd"]`).
 */
const PAGE_EXPRESSION_RE = /^\s{0,20}(?:\$\{[^{}]{1,400}\}|\{\{[^{}]{1,400}\}\}|<%[^%]{1,400}%>|<\?[^?]{1,400}\?>)\s{0,20}$/;
const isPageExpression = (value: string): boolean => PAGE_EXPRESSION_RE.test(value) && !/["'`]/.test(value.replace(/([([]\s{0,5})(["'`])[\w.-]{0,60}\2(?=\s{0,5}[)\]])|(["'`])\3/g, '$1'));

/** The value of a setting called `name`, masked when it is or holds a credential. */
function maskSetting(name: string, value: string): string {
  if (value.trim() === '' || isPageExpression(value) || (SIZE_NAME_RE.test(name) && SIZE_VALUE_RE.test(value))) return value;
  if (/connection[\s._-]?strings?$/i.test(name)) return maskConnectionString(value);
  if (CREDENTIAL_NAME_RE.test(name) || (CREDENTIAL_IN_NAME_RE.test(name) && !PLAIN_VALUE_RE.test(value)) || (KEY_NAME_RE.test(name) && RANDOM_VALUE_RE.test(value))) return maskKeepingLines(value);
  return value;
}

const ATTRIBUTE = String.raw`\s{1,200}[\w:.-]{1,80}\s{0,20}=\s{0,20}(?:"[^"]{0,4000}"|'[^']{0,4000}')`;
/** An element with a value beside its name: `<add key="…" value="…"/>`, in either order, on one line or several. */
const SETTING_TAG_RE = new RegExp(String.raw`<[a-z][\w:.-]{0,60}(?:${ATTRIBUTE}){2,40}\s{0,200}/?>`, 'gi');
const NAME_ATTRIBUTE_RE = /\s(?:key|name)\s{0,20}=\s{0,20}(?:"([^"]*)"|'([^']*)')/i;
const VALUE_ATTRIBUTE_RE = /(\svalue\s{0,20}=\s{0,20})("[^"]*"|'[^']*')/i;
/** An element that keeps its value in another below it: `<setting name="…"><value>…</value>`. */
const SETTING_ELEMENT_RE = new RegExp(String.raw`(<setting(?:${ATTRIBUTE}){1,20}\s{0,200}>\s{0,200}<value(?:${ATTRIBUTE}){0,4}\s{0,20}>)([^<]{1,8000})`, 'gi');
/** `<ClearTextPassword>…</ClearTextPassword>`, and the header of a SOAP call: `<wsse:Password Type="…">…</wsse:Password>`. */
const CREDENTIAL_ELEMENT_RE = new RegExp(String.raw`(<(?:[\w.-]{1,40}:)?[\w.-]{0,60}?(?:${CREDENTIAL_WORD})(?:${ATTRIBUTE}){0,6}\s{0,20}>)([^<]{1,8000})(?=<)`, 'gi');
/**
 * A name and its value in two elements beside each other (CIX-7): `<field>Api_Key__c</field><value …>…</value>` of
 * Salesforce's custom metadata, and `<name>…</name><value><stringValue>…` of its flows.
 */
const NAMED_VALUE_RE = /(<(field|name)>\s{0,20}([\w.]{1,120}?)(?:__c)?\s{0,20}<\/\2>\s{0,200}(?:<dataType>\w{1,40}<\/dataType>\s{0,200})?<value(?:\s[^<>]{0,200})?>\s{0,200}(?:<stringValue>)?)([^<]{1,8000})(?=<)/gi;
/** What a load package of SSIS marks as sensitive (CIX-10): `<DTS:Property DTS:Name="ParameterValue" DTS:Sensitive="1">…</DTS:Property>`. */
const SENSITIVE_ELEMENT_RE = /(\bSensitive\s{0,20}=\s{0,20}"(?:1|true)"[^<>]{0,2000}>)([^<]{1,8000})/gi;
/**
 * The type of a variable, a parameter or a column, between its name and its value: `: string`, `text`, `[32]`,
 * `CONSTANT VARCHAR2(30)`, `nvarchar(50) NOT NULL`, `As String`. It stands on the line of the name, and a word that joins
 * two sentences or conditions is none.
 */
const DECLARED_TYPE = String.raw`(?:\w{0,20}\s{1,20}as\s{1,20}string|[ \t]{0,5}\[[^\]'"\r\n]{0,20}\]`
  + String.raw`|(?:[ \t]{1,20}|[ \t]{0,20}[?!]?:[ \t]{0,20})(?:constant[ \t]{1,20})?(?!(?:is|and|or|in|then|else|was|were|for|of|to|from|where|must|if|when|with|by|not|default)\b|type\s{0,20}=)[a-z_][\w.%]{0,60}`
  + String.raw`(?:<[^<>'"\r\n]{0,60}>|[ \t]{0,5}\([^()'"\r\n]{0,40}\)|\[[^\]'"\r\n]{0,20}\]|\?){0,3}`
  + String.raw`(?:[ \t]{1,20}(?:varying(?:[ \t]{0,5}\([ \t]{0,5}\d{1,9}[ \t]{0,5}\))?|not[ \t]{1,5}null|null|collate[ \t]{1,5}[\w."]{1,60})|[ \t]{0,5}\|[ \t]{0,5}(?:null|undefined|none)){0,4})`;
/** What a language writes before the quotes of a text: `N'…'` of SQL Server, `b"…"` of Python. */
const LITERAL_PREFIX = String.raw`(?:(?:u&|rb|br|[nebrfu@])(?=["']))?`;
/**
 * `password="…"` with everything between the quotes, whatever sign gives the value (`:=`, `=>`, `DEFAULT`) and whatever
 * type stands between the name and it. A quote that is doubled belongs to the value. What a parser compares its `token`
 * with is none.
 */
const CREDENTIAL_LITERAL_RE = new RegExp(
  String.raw`((?:${CREDENTIAL_WORD})(?:${DECLARED_TYPE})?(?:\s{0,20}(?::=|=>|=(?!=))|\s{1,20}default\b)\s{0,20}${LITERAL_PREFIX})("(?=\S)(?:[^"\r\n]|""){1,4000}"|'(?=\S)(?:[^'\r\n]|''){1,4000}')`,
  'gi',
);
/** `CREATE USER … IDENTIFIED BY "…"`, `ALTER ROLE … PASSWORD '…'`. */
const LOGIN_PASSWORD_RE = /(\b(?:create|alter)\s{1,20}(?:user|role|login)\b[^;'"]{1,200}?\b(?:identified\s{1,20}by|password)\s{1,20}(?:values\s{1,20})?)("[^"\r\n]{1,400}"|'(?:[^'\r\n]|''){1,400}')/gi;
const CONNECTION_ATTRIBUTE_RE = /(connectionstring\s{0,20}=\s{0,20})("[^"]{1,4000}"|'[^']{1,4000}')/gi;
/** A credential of a connection string wherever it stands: after a `;` or as the first thing between quotes or tags. */
const LOOSE_CREDENTIAL_RE = new RegExp(
  String.raw`((?:[;"'>]|${QUOTE_ENTITY})\s{0,20}(?:password|pwd|passwd|accountkey|sharedaccesskey|sharedaccesssignature)\s{0,20}=\s{0,20}'?)`
  // nothing comes behind the repeated parts that could fail, so a part can take many letters at once: one by one, a long value took a hundred times as long
  + String.raw`(?:${QUOTE_ENTITY}(?:[^<\r\n&]+|(?!${QUOTE_ENTITY})&)+(?:${QUOTE_ENTITY})?|(?<=')[^'\r\n]+(?=')|(?:(?!${QUOTE_ENTITY})&#?\w{1,8};|[^\s;"'<>&]+|[^\S\r\n]+(?=[^\s;"'<>&=]+\s{0,20}[;"'<]))+)`,
  'gi',
);
/** The signature of a link to a file in cloud storage. */
const SIGNATURE_RE = /([?&;]sig=)[^\s"'&<>]+/gi;

const inQuotes = (quoted: string, mask: (value: string) => string): string => quoted[0] + mask(quoted.slice(1, -1)) + quoted[0];

/**
 * Masks the credentials of settings files, pages and connection strings, and nothing else: connection strings keep
 * server, database and user, a setting keeps its name. Lines stay where they are, so a whole file can go through it
 * before it is cut into passages: an attribute's name and its value can be on two lines.
 */
export function redactSecretsInMarkup(text: string): string {
  if (!/[=<]|\bdefault\b|\bidentified\b|\bpassword\b/i.test(text)) return text;
  return text
    .replace(CONNECTION_ATTRIBUTE_RE, (_, key: string, quoted: string) => key + inQuotes(quoted, maskConnectionString))
    .replace(SETTING_TAG_RE, (tag) => {
      const named = NAME_ATTRIBUTE_RE.exec(tag);
      const name = named?.[1] ?? named?.[2];
      return name === undefined ? tag : tag.replace(VALUE_ATTRIBUTE_RE, (_, key: string, quoted: string) => key + inQuotes(quoted, (value) => maskSetting(name, value)));
    })
    .replace(SETTING_ELEMENT_RE, (all, head: string, value: string) => {
      const named = NAME_ATTRIBUTE_RE.exec(head);
      const name = named?.[1] ?? named?.[2];
      return name === undefined ? all : head + maskSetting(name, value);
    })
    .replace(NAMED_VALUE_RE, (_, head: string, _element: string, name: string, value: string) => head + maskSetting(name, value))
    .replace(CREDENTIAL_ELEMENT_RE, (all, head: string, value: string) => (value.trim() === '' ? all : head + maskKeepingLines(value)))
    .replace(SENSITIVE_ELEMENT_RE, (all, head: string, value: string) => (value.trim() === '' ? all : head + maskKeepingLines(value)))
    .replace(CREDENTIAL_LITERAL_RE, (_, key: string, quoted: string) => key + inQuotes(quoted, maskKeepingLines))
    .replace(LOGIN_PASSWORD_RE, (_, key: string, quoted: string) => key + inQuotes(quoted, maskKeepingLines))
    .replace(LOOSE_CREDENTIAL_RE, `$1${REDACTED_VALUE}`)
    .replace(SIGNATURE_RE, `$1${REDACTED_VALUE}`);
}

/**
 * The small words with which a sentence goes on after a colon: "Signed in with a wrong password: the lamp is still in the basket.", "No
 * accounts with a password: everybody gets a link by email." (a brief that the agent then read with a hole in its rule, #2225). Only a
 * bare one after `: `, with another word behind it, is no value; in quotes, after `=`, or alone it stays one.
 */
const SMALL_WORD = 'the|an?|its?|this|that|these|those|he|she|they|we|you|i|no|not|nothing|nobody|everybody|everyone|each|every|all|somebody|someone|anybody|anyone|instead|there|then|still|jeder|jede|alle|jemand|der|die|das|den|ein|eine|es|er|sie|wir|man|nichts|kein|keine|le|la|les|une?|il|elle|on|rien|chacun|chaque|tous|el|los|las|una|se|nada|todos|cada|alguien';
/** The words with which a rule goes on: "Password: must have a digit", "never write a secret: write where it is found". */
const WORD_OF_A_RULE = 'must|may|should|shall|can|is|are|has|have|if|when|only|at|for|with|who|which|how|what|where|write|say|ask|use|see|muss|darf|soll|kann|ist|hat|nur|wenn|bei|mit|doit|peut|est|si|pour|avec|debe|puede|es|para|con';
/** How much: "Password: at least 12 characters", "Passwort: mindestens 12 Zeichen". */
const AN_AMOUNT = 'at least|at most|min(?:imum)?|max(?:imum)?|between|up to|mindestens|höchstens|zwischen|bis zu|au moins|au plus|entre|al menos|como mínimo';
const SENTENCE_GOES_ON = String.raw`(?<=:\s{1,3})(?:(?:${SMALL_WORD}|${WORD_OF_A_RULE})\s{1,3}[a-zà-ÿ]|(?:${AN_AMOUNT})\s{1,3}(?:\d{1,4}(?![^\s.,;:)])|[a-zà-ÿ]))`;

/** The number behind {@link SIZE_BEFORE_CREDENTIAL} in code: `SHORTEST_PASSWORD = 10`, `"minPassword": 8,`. */
const SIZE_GOES_ON = String.raw`(?<=${SIZE_BEFORE_CREDENTIAL}["']?\s{0,3}(?::=|[:=])\s{0,3})(?:=\s{0,3})?\d{1,3}(?![^\s,;)\]}])`;
/** The signs that end the bold name in Markdown: `**Password:** Winter-2026`. The value stands behind them (`maskGivenInDocument`). */
const BOLD_ENDS = String.raw`(?<=:\s{0,3})[*_]{2,3}(?=\s)`;
/** The type of a parameter, a field or a column behind its name: `(password: string): Promise<void>`, `token: string | null`. */
const TYPE_GOES_ON = String.raw`(?<=:\s{0,3})(?:string|str|bytes|SecureString)(?=\s{0,3}(?:[,;)}\]>|=]|$))`;

/**
 * Value patterns that look like credentials inside free text (log lines,
 * stderr of MCP servers). Each match keeps its prefix (the key name or
 * scheme) so the line stays readable.
 */
const TEXT_SECRET_PATTERNS: Array<[RegExp, string | ((all: string, prefix: string, rest?: string) => string)]> = [
  // Authorization: Bearer abc / Basic abc
  [/\b(authorization\s*[:=]\s*)(?:bearer|basic|token)?\s*[^\s,;"']+/gi, `$1${REDACTED_VALUE}`],
  [/\b(bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, `$1${REDACTED_VALUE}`],
  // "Authorization": "Basic abc", "cookie":"sid=abc": the headers of a call in JSON or in code, up to the quote that ends the value
  [/(\b(?:authorization|cookie)(?:\\{0,8}["'])\s{0,20}(?::|=>|=)\s{0,20}(?:\[\s{0,20})?\\{0,8}["'])(?:[^"'\\\r\n]|\\(?!\\{0,8}["']))+/gi, `$1${REDACTED_VALUE}`],
  // --password abc, of a command
  [/((?:^|\s)--(?:password|passwd|token|secret|api-key|access-token|client-secret)\s{1,20}\\{0,8}["']?)[^\s"'\\-][^\s"'\\]*/gi, `$1${REDACTED_VALUE}`],
  // api_key=..., "token": "...", password: ..., Passwort: ...; also in JSON that stands in a text of JSON, where backslashes stand before each quote
  [new RegExp(String.raw`((?:api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|secret(?:[_-]?access)?[_-]?key|secret|password|passwd|passwort|kennwort|contrase[nñ]a|mot de passe|token)(?:\\{0,8}["'])?\s*(?::=|=>|={1,3}|[:：])\s*(?:(?:u&|rb|br|[nebrfu@])(?=["']))?(?:\\{0,8}["'])?)(?!${SENTENCE_GOES_ON}|${SIZE_GOES_ON}|${TYPE_GOES_ON}|${BOLD_ENDS})(?:[^\s"',;&\\]|\\(?!\\{0,8}["']))+`, 'gi'), `$1${REDACTED_VALUE}`],
  // 密码：…, 密钥=…: only a value in the letters of a keyboard, since a rule about passwords goes on in Chinese
  [/((?:密码|密碼|口令|密钥|密鑰|秘钥|令牌)["'”]?\s{0,20}(?:[:=：]|是|为|為)\s{0,20}["'“]?)[\x21\x23-\x25\x28-\x2b\x2d-\x3a\x3c-\x7e]{4,}/g, `$1${REDACTED_VALUE}`],
  // SAS and Oracle's loaders: pw=..., orapw="..."
  [/\b((?:ora)?pw=["']?)[^\s"',;&)]+/gi, `$1${REDACTED_VALUE}`],
  // Well-known token shapes
  [/\b(sk-(?:ant-)?)[A-Za-z0-9_-]{16,}/g, `$1${REDACTED_VALUE}`],
  // GitHub tokens: classic `ghs_` + 36 letters and digits, and the stateless installation token
  // `ghs_<app id>_<JWT>` (dots, dashes and underscores) GitHub began rolling out on 2026-04-27.
  [/\b(gh[pousr]_)[A-Za-z0-9_.-]{20,}/g, `$1${REDACTED_VALUE}`],
  [/\b(xox[abprs]-)[A-Za-z0-9-]{10,}/g, `$1${REDACTED_VALUE}`],
  // Slack's tokens of an app, those that renew others, and the ones that end after 12 hours (https://docs.slack.dev/authentication/using-token-rotation)
  [/\b(xapp-|xoxe-|xoxe\.x(?:ox[bp]|app)-)[A-Za-z0-9-]{16,}/g, `$1${REDACTED_VALUE}`],
  // The key id of a user of AWS, and of a session
  [/\b(AKIA|ASIA)[A-Z0-9]{16}\b/g, `$1${REDACTED_VALUE}`],
  // The keys of payment providers and other services, whose letters say what they are wherever they stand
  [/\b([rs]k_(?:live|test)_)[A-Za-z0-9]{16,}/g, `$1${REDACTED_VALUE}`],
  [/\b(whsec_)[A-Za-z0-9+/=]{16,}/g, `$1${REDACTED_VALUE}`],
  [/\b(github_pat_)[A-Za-z0-9_]{20,}/g, `$1${REDACTED_VALUE}`],
  // GitLab's: of a person, an application, a deployment, a runner, a trigger, a job, SCIM (https://docs.gitlab.com/security/tokens/)
  [/\b(gl(?:pat|oas|dt|rt|ptt|cbt|soat)-)[A-Za-z0-9_.-]{20,}/g, `$1${REDACTED_VALUE}`],
  // Atlassian's, Linear's and Figma's
  [/\b(AT[AC]TT)[A-Za-z0-9_=-]{24,}/g, `$1${REDACTED_VALUE}`],
  [/\b(lin_(?:api|oauth|wh)_)[A-Za-z0-9]{24,}/g, `$1${REDACTED_VALUE}`],
  [/\b(fig(?!ma_)[a-z]{1,2}_)[A-Za-z0-9_-]{32,}/g, `$1${REDACTED_VALUE}`],
  // Nexgile's own (LST-5): of a person, a program, an app, a trial, a runner, the address of a task or of alarms, a sender, the key proxy, the Runtime of an agent;
  // and the key that pairs a machine. Each has 43 letters or more, so a name like `nfs_mount_options` stays
  [/\b((?:ng(?:p|s|at|rt|ac|dc|t)|nr[bs]|nx(?:[acdgmprs]|kp)|nf[as])_)[A-Za-z0-9_-]{40,}/g, `$1${REDACTED_VALUE}`],
  // a cookie of ours, wherever its name stands
  [/\b(nexgile(?:_session|_signin|-preview)=)[^\s;,"'<>&]{16,}/g, `$1${REDACTED_VALUE}`],
  [/\b(NXM-)(?:[0-9A-Z]{4}-){3}[0-9A-Z]{4}\b/g, `$1${REDACTED_VALUE}`],
  [/\b(AIza)[A-Za-z0-9_-]{35}(?![A-Za-z0-9_-])/g, `$1${REDACTED_VALUE}`],
  [/(\bhooks\.slack\.com\/services\/)T[A-Z0-9]{6,}\/B[A-Z0-9]{6,}\/[A-Za-z0-9]{16,}/g, `$1${REDACTED_VALUE}`],
  // A JSON Web Token. What only begins like one is passed as a whole: "-eyJ1-eyJ1-…" would be read again from each of them
  [/\b(eyJ)[A-Za-z0-9_-]{8,}(\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{16,})?/g, (all, prefix, rest) => (rest ? prefix + REDACTED_VALUE : all)],
  // user:password@host in URLs. Only the last letter of `postgres` is looked at: a text of "a-a-a-…" would be read again from each of them
  [/([a-z0-9+.-]:\/\/[^\s:/@]+:)[^\s@/]+@/gi, `$1${REDACTED_VALUE}@`],
];

// ── what a person writes in a document (#2231) ──────────────────────────────

/** A password's name as it stands in a sentence, and a key's, whose two words the patterns above join with `_` or `-`. */
const NAME_IN_WORDS = 'password|passphrase|passwort|kennwort|contrase[nñ]a|mot de passe|(?:api|access|secret) key';
/** The signs of Markdown and the quotes in which a value may stand. */
const OPENS = String.raw`["'\x60*_„“”«]{0,3}`;
/** A value in a sentence, up to a sign that no sentence has inside a word. The backslash is Markdown's: `Winter\_2026`. */
const WORD_IN_SENTENCE = String.raw`((?:[^\s"'\x60*“”»|<>(),;\\]|\\(?=[_*.!#+-])){8,200})(?![\w(])`;
/**
 * What a letter and a digit do not make a secret: a method (`SHA-256`), a length ("12-character"), a day, the number of a rule
 * (`REQ-AUTH-001`), the name of a setting (`DB_PASSWORD_2`), an address, and a place to fill in.
 */
const NO_SECRET_RES = [
  /^(?:sha|md|pbkdf|argon|bcrypt|scrypt|base|aes|rsa|utf|oauth|openid|scram|hmac|iso|nist|rfc|owasp|totp|2fa|mfa|http)-?_?\d|^(?:2fa|mfa|otp)\b/i,
  /^\d+-\p{L}+$|^\d{4}-\d\d/u,
  /^[A-Z][A-Z0-9]*(?:[-_][A-Z0-9]+)*[-_]\d+(?:\.\d+)*$|^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/,
  /:\/\/|^[^@\s]+@[\w-]+(?:\.[\w-]+)+$|^[<{[$%]|\[REDACTED\]|^(?:change-?me|example|your[-_]|xxx)/i,
];
/** Whether somebody made up this word to be a password: letters and digits, and in a sentence also a sign, a large letter inside, or many of them. */
function looksGiven(word: string, inSentence: boolean): boolean {
  if (word.length < (inSentence ? 8 : 6) || !/\d/.test(word) || !/\p{L}/u.test(word) || NO_SECRET_RES.some((none) => none.test(word))) return false;
  return !inSentence || word.length >= 16 || /[^\p{L}\d]/u.test(word) || (/\p{Lu}/u.test(word) && /\p{Ll}/u.test(word));
}

/** `**Password:** Winter-2026`, `- **Password of the lab**: Winter-2026`, with what stands behind it on its line. */
const BOLD_NAME_RE = new RegExp(
  String.raw`((\*{2,3}|_{2,3})([^\s*_:|][^*_:|\r\n]{0,40}\s)?(?:${NAME_IN_WORDS}|passwd|(?:api|access|secret)[-_]?key|secret|token)(?:\s(?:of|for|to|für|von|pour|de|para)\s[^*_:|\r\n]{1,40})?(?:\s?[:：]\2|\2\s?[:：])[ \t]{1,3}${OPENS})`
  + String.raw`([^\s"'\x60*]{1,400})(?=([^\r\n]{0,20}))`,
  'gi',
);
/** "The password for the test system is Winter-2026", "API key: a1b2c3…". */
const NAME_IS_RE = new RegExp(
  String.raw`((?:(?:${NAME_IN_WORDS})(?:\s(?:for|of|to|on|für|von|des|der|zum|pour|de|du|para|del)\s[^.:;!?|\r\n]{1,60}?)?\s(?:is|was|ist|lautet|war|est|es)|(?:api|access|secret) key\s?[:=])\s${OPENS})${WORD_IN_SENTENCE}`,
  'gi',
);
/** "It opens with the password Winter-2026." */
const WITH_NAME_RE = new RegExp(String.raw`(\b(?:the|with|your|our|a|das|dem|dein|ihr|mit|le|la|el|su)\s(?:${NAME_IN_WORDS})\s${OPENS})${WORD_IN_SENTENCE}`, 'gi');
/** The name of a row or of a column that holds passwords: `Password`, `**Admin password**`. */
const CELL_NAME_RE = new RegExp(String.raw`^[*_\x60\s]{0,6}(?:[\p{L}-]{1,30}\s){0,3}(?:${NAME_IN_WORDS}|token|secret)[\s:*_\x60]{0,6}$`, 'iu');
const TABLE_ROW_RE = /^\s{0,20}(?:>\s?)?\|/;
const SEPARATOR_ROW_RE = /^[\s>|:-]{0,2000}-[\s|:-]{0,2000}$/;

/** A row of a table without what a password's row or column says. The other cells stay letter by letter. */
function maskRow(line: string, columns: ReadonlySet<number>): string {
  const cells = line.split('|');
  for (let i = 1; i < cells.length; i++) {
    const cell = cells[i]!;
    if (cell.length > 400 || cells[i - 1]!.length > 200 || !(columns.has(i) || CELL_NAME_RE.test(cells[i - 1]!))) continue;
    const word = cell.replace(/^[\s`*]+|[\s`*]+$/g, '');
    // more than one word is a rule about it, or what happens with it
    if (!/\s/.test(word) && looksGiven(word, false)) cells[i] = cell.replace(word, () => REDACTED_VALUE);
  }
  return cells.join('|');
}
function maskTables(text: string): string {
  const lines = text.split('\n');
  let columns: ReadonlySet<number> = new Set();
  for (const [i, line] of lines.entries()) {
    if (line.length > 20_000 || !TABLE_ROW_RE.test(line)) {
      if (columns.size > 0) columns = new Set();
      continue;
    }
    const next = lines[i + 1];
    if (next !== undefined && TABLE_ROW_RE.test(next) && SEPARATOR_ROW_RE.test(next)) columns = new Set(line.split('|').flatMap((cell, at) => (cell.length <= 200 && CELL_NAME_RE.test(cell) ? [at] : [])));
    else lines[i] = maskRow(line, columns);
  }
  return lines.join('\n');
}

/**
 * The passwords that people write into a brief: behind a bold name, in a table, or in a sentence ("The test system opens with the
 * password …"). Only a word goes that somebody made up to be one, so what a text says about passwords stays as it is. Alone
 * behind a bold `Password:` any word is one, as it is without the bold.
 */
function maskGivenInDocument(text: string): string {
  if (!/pass(?:w|phrase)|kennwort|contrase|mot de passe|key|secret|token/i.test(text)) return text;
  const inWords = (all: string, before: string, word: string) => {
    const said = word.replace(/[.:!?]+$/, '');
    return looksGiven(said, true) ? before + REDACTED_VALUE + word.slice(said.length) : all;
  };
  let out = text;
  if (out.includes('**') || out.includes('__')) {
    out = out.replace(BOLD_NAME_RE, (all, before: string, _signs: string, whose: string | undefined, word: string, after: string) => {
      const isAlone = whose === undefined && word.length > 2 && word !== REDACTED_VALUE && !NO_SECRET_RES.at(-1)!.test(word) && after.replace(/[\s*_`"'.\\]/g, '') === '';
      return isAlone || looksGiven(word, false) ? before + REDACTED_VALUE : all;
    });
  }
  out = out.replace(NAME_IS_RE, inWords).replace(WITH_NAME_RE, inWords);
  return out.includes('|') ? maskTables(out) : out;
}

/**
 * Redact credential-looking values inside free text. Value-pattern based
 * (unlike the key-name helpers above) because log lines have no keys.
 */
export function redactSecretsInText(text: string): string {
  let out = redactSecretsInMarkup(text);
  for (const [pattern, replacement] of TEXT_SECRET_PATTERNS) {
    out = typeof replacement === 'string' ? out.replace(pattern, replacement) : out.replace(pattern, replacement);
  }
  return maskGivenInDocument(out);
}

/** Who the app runs as, for {@link redactEventInPlace}. Both optional: the renderer knows neither name. */
export interface EventRedactionContext {
  /** The home folder, e.g. `os.homedir()` */
  home?: string;
  /** The OS user name, e.g. `os.userInfo().username`; ignored when shorter than 3 characters */
  userName?: string;
  /** Compare paths in any letter case: true on Windows and macOS (the default), false on Linux */
  caseInsensitive?: boolean;
}

/** What replaces the home folder, the user name and an email address in a crash report. */
export const HOME_PLACEHOLDER = '~';
export const USER_PLACEHOLDER = '<user>';
export const EMAIL_PLACEHOLDER = '<email>';

/**
 * An email address inside free text (DSK-08: no email in a crash report). The part before `@` must not follow
 * another address character or a path separator, so `node_modules/@scope/pkg`, `assets/icon@2x.png` and
 * `pkg@1.2.3` (no letters after the last dot) stay; a home folder named like an address is already `~`.
 */
const EMAIL_PATTERN = /(?<![A-Za-z0-9._%+\-/\\])[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}(?![A-Za-z0-9-])/g;

/**
 * Keys whose values are the person's own words or files (a prompt, a message, a file's text), not
 * diagnostics. In `extra` and breadcrumb `data`, their values are removed whatever they hold.
 */
const CONTENT_KEY_PATTERN = /prompt|^(?:content|contents|text|input|inputs|messages|query|body|transcript|response|completion|output)$/i;

const MAX_EVENT_DEPTH = 12;

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** The spellings a home folder takes in a report: as given, with `/` or `\`, and URL-encoded. */
function homeSpellings(home: string): string[] {
  const trimmed = home.replace(/[\\/]+$/, '');
  if (trimmed.length < 2) return [];
  const forward = trimmed.replace(/\\/g, '/');
  const backward = trimmed.replace(/\//g, '\\');
  const spellings = new Set([trimmed, forward, backward]);
  try {
    spellings.add(encodeURI(forward));
  } catch {
    // a lone surrogate: no encoded spelling
  }
  // Longest first, so a longer spelling is replaced before a shorter one inside it
  return [...spellings].sort((a, b) => b.length - a.length);
}

/** Builds the string redaction a report's text gets: home folder, user name, credentials, then email addresses. */
export function eventTextRedactor(context: EventRedactionContext): (text: string) => string {
  const flags = context.caseInsensitive === false ? 'g' : 'gi';
  const home = context.home ? homeSpellings(context.home) : [];
  const homePattern = home.length ? new RegExp(home.map(escapeRegExp).join('|'), flags) : undefined;
  const userName = context.userName?.trim();
  // The name only where it is not part of a longer word ("dev" stays in "devtools")
  const userPattern = userName && userName.length >= 3
    ? new RegExp(`(?<![\\p{L}\\p{N}_])${escapeRegExp(userName)}(?![\\p{L}\\p{N}_])`, 'giu')
    : undefined;
  return (text: string) => {
    let out = text;
    if (homePattern) out = out.replace(homePattern, HOME_PLACEHOLDER);
    if (userPattern) out = out.replace(userPattern, USER_PLACEHOLDER);
    return redactSecretsInText(out).replace(EMAIL_PATTERN, EMAIL_PLACEHOLDER);
  };
}

/**
 * Remove personal data from a Sentry event in place before it is sent (DSK-08). Every string in it
 * (exception values, stack frame `filename`, `abs_path` and `module`, `message`, breadcrumb
 * messages, `extra`, `contexts`, `tags`, debug image paths) loses the home folder (to `~`), the
 * OS user name (to `<user>`), credential-looking values (`[REDACTED]`, as Export logs does) and email
 * addresses (to `<email>`);
 * frame paths keep their file names and line numbers, and are rewritten the same way as the debug
 * images, so source maps still match. Values of content keys (a prompt, a message's text) in
 * `extra` and breadcrumb `data` are removed, and `server_name` (the machine's name) is dropped.
 */
export function redactEventInPlace<E extends object>(event: E, context: EventRedactionContext = {}): E {
  const redact = eventTextRedactor(context);
  const ancestors = new WeakSet<object>();

  const walk = (node: unknown, depth: number, dropContent: boolean): unknown => {
    if (typeof node === 'string') return redact(node);
    if (node === null || typeof node !== 'object' || depth >= MAX_EVENT_DEPTH || ancestors.has(node)) return node;
    ancestors.add(node);
    try {
      if (Array.isArray(node)) {
        for (let i = 0; i < node.length; i++) node[i] = walk(node[i], depth + 1, dropContent);
        return node;
      }
      const record = node as Record<string, unknown>;
      for (const key of Object.keys(record)) {
        const value = record[key];
        if (dropContent && value !== null && value !== undefined && CONTENT_KEY_PATTERN.test(key)) {
          record[key] = REDACTED_VALUE;
        } else {
          record[key] = walk(value, depth + 1, dropContent);
        }
      }
      return node;
    } finally {
      ancestors.delete(node);
    }
  };

  const record = event as Record<string, unknown>;
  delete record.server_name;
  for (const key of Object.keys(record)) {
    if (key === 'breadcrumbs' && Array.isArray(record.breadcrumbs)) {
      for (const crumb of record.breadcrumbs as Array<Record<string, unknown>>) {
        if (!crumb || typeof crumb !== 'object') continue;
        for (const field of Object.keys(crumb)) crumb[field] = walk(crumb[field], 1, field === 'data');
      }
    } else {
      record[key] = walk(record[key], 0, key === 'extra');
    }
  }
  return event;
}
