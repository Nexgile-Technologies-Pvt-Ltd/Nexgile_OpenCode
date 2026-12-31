/**
 * Keys and tokens of known shapes, each with its exact place. The Runtime puts `[key 1 kfzqt]` in the place of the key alone, and the
 * sentence around it stays (SHP-3). The check of a package refuses a file that holds one (PKG-4).
 *
 * The shapes come from `packages/shared/src/security-scan/credential-rules.ts` and
 * `packages/shared/src/artifacts/secret-patterns.ts` (ART-23, DRD-9), with their tests. Those look at whole lines. A
 * password without a known shape is not found: that needs its name beside it, and prose is full of such lines.
 */

interface SecretShape {
  id: string
  /**
   * Global. The group `key` is the value when the shape needs words around it, and without the group `rest` it is none. Every repeat is bounded
   * or runs over one kind of character.
   */
  pattern: RegExp
}

/** Keys of services that begin with a word of their own. They are looked for at once: one look for each would take as long as all the others together. */
const BEGIN_WITH_THEIR_NAME = [
  /(?:IQoJb3JpZ2lu|FwoGZXIvYXdz)[A-Za-z0-9+/]{60,4000}={0,2}/,
  /GOCSPX-[A-Za-z0-9_-]{28}(?![A-Za-z0-9_-])/,
  /pypi-Ag[A-Za-z0-9_-]{50,1000}/,
  /dckr_[po]at_[A-Za-z0-9_-]{20,60}/,
  /do[oprs]_v1_[a-f0-9]{64}\b/,
  /dapi[a-f0-9]{32}(?:-\d{1,2})?\b/,
  /hv[sbr]\.(?=[A-Za-z_-]{0,200}\d)[A-Za-z0-9_-]{24,300}/,
  /dp\.(?:pt|st|ct|sa|scim|audit)\.(?:[a-z0-9_-]{2,35}\.)?[A-Za-z0-9]{40,44}\b/,
  /lin_(?:api|oauth)_[A-Za-z0-9]{40,64}\b/,
  /ntn_[A-Za-z0-9]{40,50}\b/,
  /fig[dour]_(?=[A-Za-z_-]{0,60}\d)[A-Za-z0-9_-]{36,60}/,
  /PMAK-[a-f0-9]{24}-[a-f0-9]{34}\b/,
  /gl(?:sa_[A-Za-z0-9]{32}_[a-f0-9]{8}\b|c_eyJ[A-Za-z0-9+/]{30,400}={0,2})/,
  /NRAK-[A-Z0-9]{27}\b/,
  /sntry[su]_[A-Za-z0-9+/=_-]{40,400}/,
  /fm[12][ar]?_[A-Za-z0-9+/_-]{40,4000}={0,3}/,
  /(?:sbp_[a-f0-9]{40}\b|sb_secret_[A-Za-z0-9_-]{20,60})/,
  /pscale_(?:tkn|pw|oauth)_[A-Za-z0-9_.=-]{32,64}/,
  /rubygems_[a-f0-9]{48}\b/,
  /key-[a-f0-9]{32}\b/,
  /pat[A-Za-z0-9]{14}\.[a-f0-9]{64}\b/,
  /(?:gsk_[A-Za-z0-9]{50,60}|xai-[A-Za-z0-9]{70,90}|pplx-[A-Za-z0-9]{45,60}|r8_[A-Za-z0-9]{37})\b/,
  /AGE-SECRET-KEY-1[0-9A-Z]{58}\b/,
  /xapp-\d-[A-Z0-9]{8,14}-\d{10,14}-[A-Za-z0-9]{32,80}\b/,
]

const SHAPES: readonly SecretShape[] = [
  { id: 'aws-access-key', pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
  { id: 'aws-secret-key', pattern: /\baws_?secret_?(?:access_?)?key["']?\s{0,5}[:=]\s{0,5}["']?(?<key>(?=[A-Za-z/+]{0,39}\d)[A-Za-z0-9/+]{40})(?![A-Za-z0-9/+=])/gdi },
  // each of them holds a digit, unlike the name of a style (sk-circle-bounce-delay-animation)
  { id: 'vendor-token', pattern: /\b(?:sk-(?:ant-|proj-)?(?=[A-Za-z_-]{0,200}\d)[A-Za-z0-9_-]{24,400}|gh[pousr]_[A-Za-z0-9]{36,255}|xox[abeprs]-[A-Za-z0-9-]{10,255}|AIza[0-9A-Za-z_-]{35})(?![A-Za-z0-9_])/g },
  // the key part holds a digit and a capital, so a CSS class of the same shape (sk-circle-bounce-delay) is not taken for a key
  { id: 'sk-key', pattern: /\bsk-[a-z]{2,12}-(?=[A-Za-z_-]{0,200}\d)(?=[a-z0-9_-]{0,200}[A-Z])[A-Za-z0-9_-]{20,400}/g },
  { id: 'stripe-key', pattern: /\b[rs]k_(?:test|live)_[A-Za-z0-9]{16,255}/g },
  { id: 'webhook-secret', pattern: /\bwhsec_(?=[A-Za-z+/]{0,200}\d)[A-Za-z0-9+/]{24,255}={0,2}/g },
  { id: 'nexgile-token', pattern: /\b(?:ng(?:p|s|at|rt|ac)|nr[bs])_(?=[A-Za-z_-]{0,200}\d)[A-Za-z0-9_-]{40,255}/g },
  { id: 'gitlab-token', pattern: /\bgl(?:pat|dt|rt|cbt|ptt|ft|oas|soat|agent)-(?=[A-Za-z_.-]{0,200}\d)[A-Za-z0-9_-][A-Za-z0-9_.-]{18,254}[A-Za-z0-9_-]/g },
  { id: 'atlassian-token', pattern: /\bAT(?:ATT|CTT|BB|STT)(?=[A-Za-z_=-]{0,200}\d)[A-Za-z0-9_=-]{24,400}/g },
  { id: 'github-fine-grained', pattern: /\bgithub_pat_[A-Za-z0-9_]{40,255}/g },
  { id: 'npm-token', pattern: /\bnpm_[A-Za-z0-9]{36}\b/g },
  { id: 'google-oauth-token', pattern: /\bya29\.[A-Za-z0-9_-]{30,400}/g },
  { id: 'sendgrid-key', pattern: /\bSG\.[A-Za-z0-9_-]{16,32}\.[A-Za-z0-9_-]{32,64}/g },
  { id: 'hugging-face-token', pattern: /\bhf_[A-Za-z0-9]{30,64}\b/g },
  { id: 'shop-token', pattern: /\bshp(?:at|ca|pa|ss)_[a-fA-F0-9]{32}\b/g },
  { id: 'service-key', pattern: new RegExp(String.raw`\b(?:${BEGIN_WITH_THEIR_NAME.map(({ source }) => source).join('|')})`, 'g') },
  { id: 'azure-client-secret', pattern: /(?<![A-Za-z0-9_~.-])[A-Za-z0-9_~.-]{3}\dQ~[A-Za-z0-9_~.-]{31,34}(?![A-Za-z0-9_~-])/g },
  { id: 'terraform-token', pattern: /\b[A-Za-z0-9]{14}\.atlasv1\.[A-Za-z0-9_=-]{60,70}/g },
  { id: 'telegram-token', pattern: /(?<![\d:])\d{8,10}:AA[A-Za-z0-9_-]{32,34}(?![A-Za-z0-9_-])/g },
  { id: 'mailchimp-key', pattern: /\b[a-f0-9]{32}-us\d{1,2}\b/g },
  { id: 'azure-account-key', pattern: /\b(?:AccountKey|SharedAccessKey)=(?<key>[A-Za-z0-9+/]{40,100}={0,2})/gd },
  { id: 'slack-webhook', pattern: /hooks\.slack\.com\/services\/(?<key>T[A-Z0-9]{6,20}\/B[A-Z0-9]{6,20}\/[A-Za-z0-9]{16,64})/gd },
  // what only begins like one is passed as a whole: of "-eyJ1-eyJ1-…" everything behind each of them would be read again
  { id: 'jwt', pattern: /\beyJ[A-Za-z0-9_-]{8,}(?<rest>\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{16,})?/g },
  // a token after "Bearer": long, and holding a digit, so "Bearer token" in prose is not one
  { id: 'bearer-token', pattern: /\bBearer\s{1,5}(?<key>(?=[A-Za-z._~+/-]{0,400}\d)[A-Za-z0-9._~+/-]{20,4000}={0,2})/gd },
  // the password of `scheme://user:password@host`
  { id: 'url-password', pattern: /\b[a-z][a-z0-9+.-]{1,20}:\/\/[^\s:/@'"<>]{0,64}:(?<key>[^\s@/'"<>]{1,128})@[^\s/'"<>]/gdi },
]

/** What each shape looks like, with the words around it that it needs. A private key stands over many lines and is not among them. */
export const SECRET_PATTERNS: readonly RegExp[] = SHAPES.map(({ pattern }) => pattern)

/** What people write in place of a password. */
const PLACEHOLDER = /^(?:password|passwd|pass|pwd|secret|changeme|example|test|user|username|x+|\*+|\.+|-+|_+)$|^[<{[$%]|[>}\]]$/i
/** Amazon's own sample key is in every guide. */
const SAMPLE = /EXAMPLE/

const KEY_BEGIN = /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY(?: BLOCK)?-----/g
const KEY_END = /-----END [A-Z ]{0,30}PRIVATE KEY(?: BLOCK)?-----/g
/** A line of a key: its letters without a word between them, as a quote or a list item too, or a header such as `Proc-Type: 4,ENCRYPTED`. */
const KEY_LINE = /^[\s>|*+-]{0,20}(?:[A-Za-z0-9+/=\\]{16,}|[A-Za-z0-9+/]{1,64}={1,2}|(?:Proc-Type|DEK-Info|Version|Comment|Hash): .{0,200})[\s|\\]{0,20}$/
/** The shortest key there is (Ed25519) has 64 letters: a block with fewer than 40 is an example, as a guide holds. */
const KEY_LETTERS_MIN = 40

const KEY_BODY_MAX = 20_000

/** Where a private key begins whose last line is not there yet in a text that goes on, or -1. */
export function openPrivateKey(text: string): number {
  if (!text.includes('PRIVATE KEY')) return -1
  for (const begin of text.matchAll(KEY_BEGIN)) {
    const rest = text.slice(begin.index + begin[0].length)
    const end = rest.search(KEY_END)
    // the longest line at the end has less than 100 characters
    if ((end === -1 || end >= KEY_BODY_MAX) && rest.length < KEY_BODY_MAX + 100) return begin.index
  }
  return -1
}

/** Private keys from their first line to their last; one whose END line is missing goes on as long as its lines look like a key. */
function privateKeys(text: string): Array<[number, number]> {
  const found: Array<[number, number]> = []
  const ends = [...text.matchAll(KEY_END)]
  let next = 0
  let doneTo = 0
  /** The end of the line that a key begins on. It is looked for once and not for each key: a text can have thousands of them in one line. */
  let lineEnd = 0
  for (const begin of text.matchAll(KEY_BEGIN)) {
    if (begin.index < doneTo) continue
    const bodyFrom = begin.index + begin[0].length
    while (next < ends.length && ends[next]!.index < bodyFrom) next++
    const end = ends[next]
    let to: number
    if (end && end.index - bodyFrom < KEY_BODY_MAX) to = end.index + end[0].length
    else {
      to = bodyFrom
      if (lineEnd !== -1 && lineEnd < bodyFrom) lineEnd = text.indexOf('\n', bodyFrom)
      for (let at = lineEnd; at !== -1; ) {
        const nextEnd = text.indexOf('\n', at + 1)
        const line = text.slice(at + 1, nextEnd === -1 ? undefined : nextEnd)
        if (line.length > 20_000 || (line.trim() !== '' && !KEY_LINE.test(line))) break
        if (line.trim() !== '') to = at + 1 + line.length
        at = nextEnd
      }
    }
    const letters = text.slice(bodyFrom, end && to > end.index ? end.index : to).replace(/\\[nrt]|[^A-Za-z0-9+/=]/g, '').length
    if (letters < KEY_LETTERS_MIN) continue
    found.push([begin.index, to])
    doneTo = to
  }
  return found
}

/** Where the keys and tokens of a text stand, in no order; two shapes may name the same place. */
export function secretPlaces(text: string): Array<[number, number]> {
  const work = findSecrets(text)
  for (;;) {
    const step = work.next()
    if (step.done) return step.value
  }
}

/** The same for a text that can have some megabytes: between two shapes, whoever calls it can do something else. */
export function* findSecrets(text: string): Generator<void, Array<[number, number]>> {
  const found = text.includes('PRIVATE KEY') ? privateKeys(text) : []
  for (const { pattern } of SHAPES) {
    if (text.length > 20_000) yield
    // most texts hold nothing, and to go through no match takes twice as long as this look
    if (text.search(pattern) === -1) continue
    for (const match of text.matchAll(pattern)) {
      if (match.groups && 'rest' in match.groups && match.groups.rest === undefined) continue
      const place = match.indices?.groups?.key ?? [match.index, match.index + match[0].length]
      const value = text.slice(place[0], place[1])
      if (PLACEHOLDER.test(value) || SAMPLE.test(value)) continue
      found.push([place[0], place[1]])
    }
  }
  return found
}
