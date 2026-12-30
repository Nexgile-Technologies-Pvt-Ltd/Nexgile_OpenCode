/**
 * Keys and passwords in what the automatic review writes (PRQ-1). A review quotes code, and a finding about a key in the code is worth
 * nothing when it hands the key to everybody who reads the pull request, its mails and our database. So:
 *
 * - `secretsIn` collects the values in the changed files that look like one: a text in quotes behind a name such as `password`, a bare
 *   value of a settings file, a private key, a token whose shape everybody knows;
 * - `maskWith` takes exactly these values, and every known shape, out of each text before it is stored or written. Of a long key the
 *   first signs stay, so that its owner knows which one is meant; of a short one, nothing.
 *
 * `redactSecretsInText` alone is made for logs: it also takes out `string` of `token: string`, which would break a proposed change.
 * Pure.
 */
import { REDACTED_VALUE, redactSecretsInText } from '@nexgile/shared/utils/redaction'

const NAME = String.raw`[\w.$-]{0,60}(?:password|passwd|passphrase|passwort|kennwort|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|signing[_-]?key|encryption[_-]?key|credentials?)[\w.$-]{0,60}`
/** `password = "…"`, `"apiKey": '…'`, `password: "…"`, `setPassword("…")`. */
const NAMED_TEXT = new RegExp(String.raw`${NAME}["'\x60]?\s{0,20}(?::=|=>|={1,3}|:|\()\s{0,20}(?:[A-Za-z&]{1,2})?(["'\x60])((?:(?!\1)[^\\\r\n]|\\.){4,2000})\1`, 'gi')
/** A line of a settings file: `DB_PASSWORD=…`, `password: …`. */
const NAMED_SETTING = new RegExp(String.raw`^\s*(?:export\s+|-\s+)?${NAME}\s{0,20}[=:]\s{0,20}([^\s"'#;]{4,2000})\s*(?:[#;].*)?$`, 'i')
const SETTINGS_FILE = /(?:^|\/)\.env[^/]*$|\.(?:env|ya?ml|properties|ini|toml|conf|cfg|tfvars|config)$/i
const PRIVATE_KEY = /-----BEGIN [A-Z ]{0,30}PRIVATE KEY(?: BLOCK)?-----[\s\S]{0,20000}?(?:-----END [A-Z ]{0,30}PRIVATE KEY(?: BLOCK)?-----|$)/g
/** A run of letters in which a key of a known shape, or a password in an address, can stand. */
const RUN = /[A-Za-z0-9_\-.~+/=:@%]{12,4000}/g

/** What stands in place of a value and is none: `${DB_PASSWORD}`, `<your key>`, `changeme`, `********`, `null`. */
const NO_VALUE = /^(?:\$|<|\{|%|process\.|env[.(])|\$\{|\{\{|^(?:true|false|null|none|nil|undefined|string|text|password|secret|token|changeme|change-me|example|placeholder|required|optional|x{4,}|\*{3,}|\.{3,})$/i

const PLACE_OF_MANY = 5_000

/** The values of the files that look like a key or a password. */
export function secretsIn(files: ReadonlyArray<{ path: string; text: string }>): string[] {
  const found = new Set<string>()
  const add = (value: string) => {
    const v = value.trim()
    if (v.length >= 4 && !NO_VALUE.test(v) && found.size < PLACE_OF_MANY) found.add(v)
  }
  for (const { path, text } of files) {
    // a text with spaces behind such a name is a sentence, not a password: `passwordHint: "at least twelve signs"`
    for (const m of text.matchAll(NAMED_TEXT)) if (!/\s/.test(m[2]!)) add(m[2]!)
    if (SETTINGS_FILE.test(path)) {
      for (const line of text.split('\n')) {
        const value = NAMED_SETTING.exec(line)?.[1]
        if (value) add(value)
      }
    }
    for (const m of text.matchAll(PRIVATE_KEY)) for (const line of m[0].split('\n').slice(1, -1)) add(line)
  }
  // the longest first, so that a part of one is not taken out before the whole
  return [...found].sort((a, b) => b.length - a.length)
}

const firstSigns = (value: string): string => (value.length >= 24 ? value.slice(0, 4) : '')

/** A function that takes `secrets` and every key of a known shape out of a text. */
export function maskWith(secrets: readonly string[]): (text: string) => string {
  return (text) => {
    let out = text
    for (const s of secrets) {
      if (!out.includes(s)) continue
      // a short value may be a part of another word: `admin` of `administrator`
      if (s.length >= 12 || /[^A-Za-z]/.test(s)) out = out.replaceAll(s, `${firstSigns(s)}${REDACTED_VALUE}`)
      else out = out.replace(new RegExp(`(?<![A-Za-z0-9_])${s}(?![A-Za-z0-9_])`, 'g'), REDACTED_VALUE)
    }
    out = out.replace(PRIVATE_KEY, (block) => `${block.slice(0, block.indexOf('-----', 5) + 5)}${REDACTED_VALUE}`)
    return out.replace(RUN, (run) => redactSecretsInText(run))
  }
}
