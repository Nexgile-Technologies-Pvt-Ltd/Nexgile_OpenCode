/**
 * Passwords and keys without a shape of their own, by the name that stands before them: `DB_PASSWORD=…` in a settings file, `"clientSecret": "…"` in an answer,
 * `--password …` on a command line, "the password of the shop is …" in what somebody writes (CTL-13). `secrets.ts` finds what is known by its shape alone.
 *
 * It is for texts of developers, where such a name says what follows. A value counts when it can be one: no variable, no call, no place to fill in and no word.
 * The surer the place, the less is asked of the value: behind `PASSWORD=` a word is enough, in the middle of a sentence it takes a digit or a sign.
 */

/** Words that name a secret themselves. */
const SAYS_SECRET = String.raw`passwor[dt]|passwd|passphrase|passcode|pass\sphrase|kennwort|contrase(?:ñ|n)a|mot\sde\spasse|pwd|secret|token|credential`
/** `key` and `pass` are too many things to count alone. */
const OF_KEY = String.raw`api|app|access|account|activation|admin|auth|certificate|client|cookie|deploy|encryption|hmac|jwt|license|master|private|project|secret|service|session|shared|signing|storage|webhook|write`
const NAME = new RegExp(String.raw`(?:${SAYS_SECRET}|(?:${OF_KEY})[ _.-]?key|(?<![a-z])(?:admin|become|db|key|root|store|user)?(?:pass|pw)(?![a-z]))`, 'gi')
/**
 * What may still follow in the name: which of several it is (`_PROD`, ` 2`, `Value`), and in a sentence whose. Not what is said about a secret, such as
 * `password_policy`, `tokenType` and `secret_name`.
 */
const REST = /(?:s(?![A-Za-z]))?(?:(?:[_.-]|(?=[A-Z]))(?!(?:algorithm|age|arn|attempts?|class|count|days|endpoint|error|expir|field|file|format|hash|hint|id(?![a-z])|input|issuer|label|length|lifetime|limit|max|min|name|path|pattern|placeholder|policy|provider|ref(?![a-z])|regex|reset|rules?|scope|size|strength|ttl|type|uri|url|usage|user|version)[a-z]*)[A-Za-z0-9]{1,24}|[ _]?\d{1,3}(?![A-Za-z\d])){0,3}/iy
const WHOSE = /\s(?:of|for|to|on|in|für|von|vom|des|der|du|de|del|pour|para)\s[^:=.,;?!\n]{1,50}?(?=\s(?:is|was|now|ist|lautet|est|es)\s|\s?[:=]\s)/iy

const QUOTE = String.raw`\\{0,3}["'\x60]`
/** `=`, `:`, `=>`, `:=`, with what closes a name before it. */
const SETS = new RegExp(String.raw`(?:${QUOTE}\]?|\])?[ \t]{0,30}(?:=>|:=|[:=])[ \t]{0,30}`, 'y')
const QUOTED = /(?<open>\\{0,3})(?<quote>["'`])(?<value>(?:(?!\k<open>\k<quote>)[^\n\\]|\\(?!["'`])[^\n]){1,4096})\k<open>\k<quote>/dy
/** `define('DB_PASSWORD', '…')`, `setPassword("…")`, `new Credential("robot", "…")` */
const ARGUMENT = new RegExp(String.raw`(?:${QUOTE}[ \t]{0,8},[ \t]{0,8}|\([ \t]{0,8}(?:["'][^"'\n]{0,100}["'][ \t]{0,8},[ \t]{0,8}(?=["'][^"'\n]{4,400}["'][ \t]{0,8}\)))?)(?=["'\x60])`, 'y')
const BARE = /(?<value>[^\s"'`<>,;|]{1,4096})(?<after>[^\n]?)/dy
const IS = /["'`*_”]{0,2}[ \t]{1,3}(?:is|was|ist|lautet|est|es)[ \t]{1,3}(?:now[ \t]|jetzt[ \t]|[:=][ \t]?)?["'`*_“„«]{0,3}(?<value>[^\s"'`“”„»<>]{6,200})/dy
/** `--password …` and the line of a file for sign-ins: `password …`. */
const AFTER_SPACE = /[ \t]{1,8}["']?(?<value>[^\s"'`|;&<>]{4,4096})/dy
const TAG = /[^\n<>]{0,80}>(?<value>[^\s<>]{4,1000})<\//dy
/** `PASSWORD '…'` of SQL. */
const OF_SQL = /[ \t\n]{1,5}'(?<value>[^'\n]{4,200})'/dy
/** `DB_PASS    string   …`: a line of a table that a command prints. */
const IN_ROW = /[A-Za-z0-9_.-]{0,40}(?:[ \t]{2,60}\S{1,60}){0,3}?[ \t]{2,60}(?<value>\S{6,4096})(?=[ \t]{0,60}(?:\n|$))/dy
/** `<add key="Password" value="…"/>` */
const ATTRIBUTE = /["'][ \t]{1,5}value=["'](?<value>[^"'\n]{4,1000})["']/dy

const NOT_ONE = /^(?:[<{[$%*]|~\/|\/[\^\\#(]|\(|https?:|file:|xxx|your|my-|change_?-?me|example|placeholder|redacted|process\.|import\.|os\.|env[.([])|[>}\])]$|\$\{|\{\{|\(\)|EXAMPLE|^(?:password\d{0,1}|passwd|pass|pwd|secret|token|test|user|username|none|null|nil|true|false|undefined|unset|empty|required|optional|string|text|number|boolean|admin|root|postgres|x+|\*+|\.+|-+|_+)$/i
const HAS_DIGIT = /\d/
const HAS_LETTER = /\p{L}/u
const HAS_SIGN = /[!#$%&?+~^@*=]/
/** The next one of a list of names: `'DB_PASSWORD', 'S3_ACCESS_KEY'`. */
const IS_NAME = /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/
/** `req.body.password1`, `list[0]`, `user!.token2`, `next(token)`: a part of a program. */
const OF_PROGRAM = /^[A-Za-z_$][\w$]*(?:(?:[?!]?\.[A-Za-z_$][\w$]*)+$|[\w$.?!]*[([])/
/** `Uint8Array`, `utf8`, `sha256`, `base64url`, `Int32`. */
const TYPE = /^(?:u?int|float|utf-?|base|sha-?|md|hs|rs|es|aes-?|string|varchar|char|text|number|x)\d{1,4}[A-Za-z-]*[[\]?!]*$/i
const isOfProgram = (value: string): boolean => OF_PROGRAM.test(value) && turns(value) < 3
const turns = (value: string): number => value.match(/\p{L}(?=\d)|\d(?=\p{L})/gu)?.length ?? 0

const canBe = (value: string): boolean => value.length >= 4 && !NOT_ONE.test(value)
/** Between quotes: a word alone may be a label (`"password": "Kennwort"`). */
const isQuotedOne = (value: string): boolean => value.length >= 6 && canBe(value) && !/\s/.test(value) && !TYPE.test(value) && (HAS_DIGIT.test(value) || HAS_SIGN.test(value))
/** Without quotes and in no sure place: it has to look made up. */
const looksMadeUp = (value: string): boolean =>
  value.length >= 6 && canBe(value) && !isOfProgram(value) && !TYPE.test(value) && HAS_LETTER.test(value) && (HAS_SIGN.test(value) || turns(value) >= 3 || (value.length >= 20 && HAS_DIGIT.test(value)))
/** A line that holds nothing but a name and a value: a settings file. */
const isInSettings = (value: string): boolean => value.length >= 6 && canBe(value) && !isOfProgram(value) && !TYPE.test(value) && (HAS_DIGIT.test(value) || HAS_SIGN.test(value))
/** In a sentence. What ends it does not belong to the value. */
const isSaid = (value: string): boolean => value.length >= 6 && canBe(value) && HAS_LETTER.test(value) && (HAS_SIGN.test(value) || HAS_DIGIT.test(value)) && !TYPE.test(value) && !/^\d+-?\p{L}+$/u.test(value)

type Place = [start: number, end: number]
const at = (pattern: RegExp, text: string, index: number): RegExpExecArray | null => {
  pattern.lastIndex = index
  return pattern.exec(text)
}
const placeOf = (match: RegExpExecArray): Place => match.indices!.groups!.value!

/** What stands on the line before `index`, at most so many characters. */
function lineBefore(text: string, index: number, most = 200): string {
  const from = Math.max(0, index - most)
  return text.slice(Math.max(from, text.lastIndexOf('\n', index - 1) + 1), index)
}

function behindName(text: string, start: number, end: number): Place | null {
  const sets = at(SETS, text, end)
  if (sets) {
    const from = end + sets[0].length
    const quoted = at(QUOTED, text, from)
    if (quoted) return isQuotedOne(quoted.groups!.value!) ? placeOf(quoted) : null
    const bare = at(BARE, text, from)
    if (!bare) return null
    const before = lineBefore(text, start)
    const [first, last] = placeOf(bare)
    let value = text.slice(first, last)
    const isLastOnLine = /^[ \t\r]{0,8}(?:#[^\n]*)?(?:\n|$)/.test(text.slice(last, last + 200))
    // PASSWORD=…, as a shell and an .env file have it: nothing around the sign, and a name in capitals
    if (/^=$/.test(sets[0]) && /^[A-Z0-9_]+$/.test(text.slice(start, end)) && /(?:^|[\s"'])[A-Z0-9_]*$/.test(before)) return canBe(value) && !/^\d{1,5}$/.test(value) ? [first, last] : null
    // `Password=…;` of a connection string, `?access_token=…&`
    if (/^=$/.test(sets[0])) value = value.split('&')[0]!
    if (/^=$/.test(sets[0]) && isInSettings(value)) return [first, first + value.length]
    const isAlone = isLastOnLine && /^[\s>|+-]*(?:\d{1,6}[\s:|]+)?["']?[\p{L}\p{N}_./:@-]*$/u.test(before)
    if (isAlone && isInSettings(value)) return [first, last]
    // the end of a sentence, an argument or an address
    value = value.replace(/[.!?:)\]}&]+$/, '')
    return looksMadeUp(value) ? [first, first + value.length] : null
  }
  const argument = at(ARGUMENT, text, end)
  if (argument) {
    const quoted = at(QUOTED, text, end + argument[0].length)
    return quoted && isQuotedOne(quoted.groups!.value!) && !IS_NAME.test(quoted.groups!.value!) ? placeOf(quoted) : null
  }
  const attribute = at(ATTRIBUTE, text, end)
  if (attribute) return isQuotedOne(attribute.groups!.value!) ? placeOf(attribute) : null
  const before = lineBefore(text, start)
  if (/<[\w:.-]+[^<>]*$|<$/.test(before)) {
    const tag = at(TAG, text, end)
    return tag && isInSettings(tag.groups!.value!) ? placeOf(tag) : null
  }
  if (/(?:^|\s)--?[\w-]*$/.test(before) || /^\s*(?:(?:machine|login|account)\s+\S+\s+){0,3}$/.test(before)) {
    const value = at(AFTER_SPACE, text, end)
    if (value && isInSettings(value.groups!.value!)) return placeOf(value)
  }
  const sql = at(OF_SQL, text, end)
  if (sql) return isQuotedOne(sql.groups!.value!) ? placeOf(sql) : null
  if (/^\s*[\w.-]*$/.test(before)) {
    const value = at(IN_ROW, text, end)
    if (value && looksMadeUp(value.groups!.value!)) return placeOf(value)
  }
  const whose = at(WHOSE, text, end)
  const said = at(IS, text, end + (whose?.[0].length ?? 0))
  if (said) {
    const [first] = placeOf(said)
    const value = said.groups!.value!.replace(/[.,;:!?)*_\]]+$/, '')
    // "the secret of … is …" says much, "the password is …" only one thing
    const isSure = /pass|pwd|pw$|kennwort|contrase/i.test(text.slice(start, end)) || HAS_SIGN.test(value) || turns(value) >= 2
    return isSure && isSaid(value) ? [first, first + value.length] : null
  }
  if (!whose) {
    // "with my password …": nothing says that it is one but the look of it
    const next = at(/[ \t](?<value>[^\s"'`“”„<>]{8,200})/dy, text, end)
    const value = next?.groups!.value!.replace(/[.,;:!?)*_\]]+$/, '')
    return value !== undefined && value.length >= 8 && canBe(value) && !isOfProgram(value) && !TYPE.test(value) && HAS_DIGIT.test(value) && HAS_LETTER.test(value) && (HAS_SIGN.test(value) || turns(value) >= 2) && !/[/\\]/.test(value) ? [placeOf(next!)[0], placeOf(next!)[0] + value.length] : null
  }
  const after = at(/\s?[:=]\s{0,3}["'`*_“„]{0,3}(?<value>[^\s"'`“”„<>]{6,200})/dy, text, end + whose[0].length)
  const value = after?.groups!.value!.replace(/[.,;:!?)*_\]]+$/, '')
  return value !== undefined && isSaid(value) ? [placeOf(after!)[0], placeOf(after!)[0] + value.length] : null
}

/** What has no name before it but a place of its own. */
const PLACES: readonly RegExp[] = [
  /\bAuthorization["']?\s{0,3}[:=]\s{0,3}["'`]?(?:Basic|Token|Digest)\s{1,3}(?<value>[A-Za-z0-9+/._-]{8,4000}={0,2})/gdi,
  // `curl -u name:…`, `docker login -p …`, `sshpass -p…`, `mysql -p…`
  /\b(?:curl|wget|http)\b[^\n|;&]{0,400}?\s(?:-u|--user)[ =]?["']?[^\s:"']{1,100}:(?<value>[^\s"']{4,400})/gd,
  /\b(?:(?:docker|podman|helm registry|oc|az|twine)\s+(?:login|upload)|sshpass)\b[^\n|;&]{0,400}?\s-p\s{0,2}["']?(?<value>[^\s"']{4,4096})/gd,
  /\bmysql(?:dump|admin)?\b[^\n|;&]{0,400}?\s-p(?<value>[^\s"']{4,200})/gd,
  /\bredis-cli\b[^\n|;&]{0,200}?\s-a\s{1,3}["']?(?<value>[^\s"']{4,200})/gd,
  /\bIDENTIFIED\s{1,3}(?:WITH\s{1,3}\S{1,60}\s{1,3})?BY\s{1,3}["'](?<value>[^"'\n]{4,200})["']/gdi,
  // 64 bytes as a storage account of Azure has its keys. `sha512-` before the same is the digest of a package
  /(?<![A-Za-z0-9+/=-])(?<value>[A-Za-z0-9+/]{86}==)(?![A-Za-z0-9+/=])/gd,
]

/** Where they stand, in no order. Between two parts of a long text, whoever calls it can do something else. */
export function* findSecretsInSettings(text: string): Generator<void, Place[]> {
  const found: Place[] = []
  const isLong = text.length > 20_000
  let count = 0
  for (const match of text.matchAll(NAME)) {
    if (isLong && ++count % 500 === 0) yield
    const start = match.index
    const end = start + match[0].length
    const place = behindName(text, start, end + (at(REST, text, end)?.[0].length ?? 0))
    if (place) found.push(place)
  }
  for (const pattern of PLACES) {
    if (isLong) yield
    for (const match of text.matchAll(pattern)) {
      const [start, end] = match.indices!.groups!.value!
      if (canBe(text.slice(start, end))) found.push([start, end])
    }
  }
  return found
}

/** The same at once. */
export function secretsInSettings(text: string): Place[] {
  const work = findSecretsInSettings(text)
  for (;;) {
    const step = work.next()
    if (step.done) return step.value
  }
}
