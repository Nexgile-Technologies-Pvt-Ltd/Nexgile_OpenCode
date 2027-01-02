/**
 * What a hurried hand writes wrongly around the value of a setting, whatever the value means: the line break of `echo`, the quotation marks of a
 * shell, a placeholder that nobody has filled in, a sign that nobody sees, and a name with a typing mistake. `loadConfig` asks here before it reads
 * the values. A secret with one of these looks right to whoever has written it, and fails hours later as a wrong password.
 * What is told never has a part of a value in it.
 */

/** Free text, in which people write names as they are. */
const FREE_TEXT: ReadonlySet<string> = new Set(['PLATFORM_EMAIL_FROM', 'PLATFORM_EMAIL_REPLY_TO', 'OTEL_SERVICE_NAME', 'OTEL_RESOURCE_ATTRIBUTES'])

const PEM = '-----BEGIN '
const QUOTED = /^(?:".*"|'.*'|`.*`|[“„”].*[“”]|[‘‚’].*[‘’]|«.*»|».*«)$/s
/** `$(NAME)` is what Kubernetes leaves when it knows no such variable; the others are of a shell, of Compose and of Helm. */
const UNFILLED = /\$\([A-Za-z_][\w.-]*\)|\$\{[A-Za-z_][^{}]*\}|\{\{[^{}]*\}\}/
const TO_FILL = /^(?:<[^<>@]*>|\[[a-z][a-z _-]*\]|change[-_ ]?me|replace[-_ ]?me|fill[-_ ]?me(?:[-_ ]?in)?|to[-_ ]?do|tbd|x{3,8}|\.{3}|…)$/i
/** Of no width, or that turn the direction: none of them is ever meant in a setting. */
const UNSEEN = /[\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/
/** `LEVEL=info # or debug`: Docker reads the remark as a part of the value. */
const REMARK = /\s#(?:\s|$)/
const HOST = /^(?:[a-z0-9_.-]+|\[[0-9a-f:.]+\])$/

/** The value without one line break at its end, as the file of a secret is read too. Other settings than secrets lose the spaces around them as well. */
export function withoutLineEnd(value: string, isSecret: boolean): string {
  if (value.includes(PEM)) return value
  return isSecret ? value.replace(/\r?\n$/, '') : value.trim()
}

/** Why this can not be what somebody has meant, or null. */
export function slipIn(name: string, value: string): string | null {
  // the certificates and keys of these have lines, and spaces and line breaks around them do no harm
  if (value.includes(PEM)) return QUOTED.test(value.trim()) ? IN_MARKS : null
  if (QUOTED.test(value.trim())) return IN_MARKS
  if (TO_FILL.test(value.trim())) return 'still has what stands in an example, and nobody has filled it in'
  if (UNFILLED.test(value)) return 'has a placeholder in it, such as $(NAME) or ${NAME}, that nothing has filled in'
  if (value.trimStart().startsWith(`${name}=`)) return 'begins with its own name; give only what stands behind the ='
  if (REMARK.test(value)) return 'has a remark behind a # in it, and not every reader of such a file takes it away; give it a line of its own'
  if (FREE_TEXT.has(name)) return null
  if (value !== value.trim()) return 'begins or ends with a space or a line break'
  const unseen = UNSEEN.exec(value)
  if (unseen) return `has a sign in it that nobody sees (U+${unseen[0].charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}, at place ${unseen.index + 1}); write it anew instead of copying it`
  for (const part of /^[a-z]+:\/\//.test(value) ? value.split(',') : []) {
    const host = /^(?:https?|wss?):\/\//.test(part.trim()) ? URL.parse(part.trim())?.hostname : undefined
    if (host && !HOST.test(host)) return 'the name of the machine in this address has a sign in it that no name has'
  }
  return null
}
const IN_MARKS = 'stands in quotation marks, and they would be a part of it; take them away'

/** How many letters have to be changed, left out, put in or exchanged with their neighbour to get from one to the other; `most` and above count as `most`. */
function distance(a: string, b: string, most: number): number {
  if (Math.abs(a.length - b.length) >= most) return most
  let [before, last]: [number[], number[]] = [[], Array.from({ length: b.length + 1 }, (_, at) => at)]
  for (let i = 1; i <= a.length; i++) {
    const row = [i]
    for (let j = 1; j <= b.length; j++) {
      const same = a[i - 1] === b[j - 1] ? 0 : 1
      row[j] = Math.min(last[j]! + 1, row[j - 1]! + 1, last[j - 1]! + same)
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j]!, before[j - 2]! + 1)
    }
    if (Math.min(...row) >= most) return most
    before = last
    last = row
  }
  return last[b.length]!
}

/** Shorter names are near to those of other programs too, and a name of few parts may differ in one letter only. */
const LEAST_LETTERS = 8
const MANY_LETTERS = 16
const plain = (name: string): string => name.toUpperCase().replace(/[^A-Z0-9]/g, '')

/** The setting that was probably meant with a name that is none, or null. `names`: those that somebody has set, of which none is meant twice. */
export function meantBy(name: string, known: readonly string[], names: ReadonlySet<string> = new Set()): string | null {
  const text = plain(name)
  if (text.length < LEAST_LETTERS) return null
  const most = text.length < MANY_LETTERS ? 2 : 3
  let found: [string, number] | null = null
  for (const one of known) {
    if (names.has(one)) continue
    const far = distance(text, plain(one), most)
    if (far < (found?.[1] ?? most)) found = [one, far]
  }
  return found?.[0] ?? null
}
