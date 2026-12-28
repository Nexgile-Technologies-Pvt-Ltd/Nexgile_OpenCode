/**
 * A sequence or state diagram written the one way `beautiful-mermaid` reads, and what it would leave out of one without a word.
 *
 * Mermaid takes names of several words (`Web shop->>Card service: Pay`). The renderer reads one word before and after the arrow
 * and left the whole line out, so a drawing of such names was empty, or worse, had only some of its messages.
 */

const ARROW = '<<-->>|<<->>|-->>|->>|-->|->|--x|-x|--\\)|-\\)'
/** `Web shop->>+Card service: Pay`: who, the arrow, a bar that starts or ends, whom, and the words. */
const MESSAGE = new RegExp(`^(\\s*)([^:;,<>+]+?)\\s*(${ARROW})\\s*([+-]?)\\s*([^:;,<>+-][^:;,<>+]*?)\\s*:\\s*(.*)$`)
const PERSON = /^(\s*)(?:create\s+)?(participant|actor)\s+(.+?)(?:\s+as\s+(.+?))?\s*$/
const NOTE = /^(\s*)(note\s+(?:left of|right of|over))\s+([^:]+?)\s*:\s*(.+)$/i
/** What stands around messages, and what says something about how they are drawn. */
const AROUND = /^(?:$|%%|(?:loop|alt|opt|par|critical|break|rect|else|and|option|box)\b|end$|(?:autonumber|activate|deactivate|destroy|title|links?|properties|details)\b|acc(?:Title|Descr)\b)/
/** The renderer draws no arrow with two heads. */
const TWO_HEADS = /^<</

/** The statements with one-word names; who has more than one word is introduced where the name stands first. */
export function plainSequence([head = '', ...statements]: string[]): string[] {
  const used = new Set(statements.flatMap(line => line.match(/[^\s:;,<>+()-]+/g) ?? []))
  const names = new Map<string, string>()
  return [head, ...statements.flatMap(line => {
    const introduced: string[] = []
    const nameOf = (name: string, indent: string, isIntroduced = false): string => {
      if (!/\s/.test(name)) return name
      let word = names.get(name)
      if (word === undefined) {
        for (let n = names.size + 1; word === undefined; n++) if (!used.has(`person${n}`)) word = `person${n}`
        names.set(name, word)
        used.add(word)
        if (!isIntroduced) introduced.push(`${indent}participant ${word} as ${name}`)
      }
      return word
    }
    const person = PERSON.exec(line)
    if (person) {
      const [, indent = '', kind, name = '', shown] = person
      const word = nameOf(name, indent, true)
      return [`${indent}${kind} ${word}${shown ? ` as ${shown}` : word === name ? '' : ` as ${name}`}`]
    }
    const note = NOTE.exec(line)
    if (note) {
      const [, indent = '', where, who = '', words] = note
      const at = who.split(',').map(name => nameOf(name.trim(), indent)).join(',')
      return [...introduced, `${indent}${where} ${at}: ${words}`]
    }
    const message = MESSAGE.exec(line)
    if (!message || TWO_HEADS.test(message[3]!)) return [line]
    const [, indent = '', from = '', arrow, bar, to = '', words = ''] = message
    const [first, second] = [nameOf(from, indent), nameOf(to, indent)]
    // The renderer wants words, and takes the spaces away from them
    return [...introduced, `${indent}${first}${arrow}${bar}${second}: ${words.trim() || '\u200B'}`]
  })]
}

/** The first statement of a sequence diagram that would not be in the drawing, or null. The renderer draws no note above the first message. */
export function unreadOfSequence([, ...statements]: string[]): string | null {
  const isMessage = (line: string) => !TWO_HEADS.test(MESSAGE.exec(line)?.[3] ?? '<<')
  const lines = statements.map(line => line.trim())
  const first = lines.findIndex(isMessage)
  return lines.find((line, at) => (NOTE.test(line) ? first < 0 || at < first : !AROUND.test(line) && !PERSON.test(line) && !isMessage(line))) ?? null
}

const STATE = String.raw`(?:\[\*\]|[\w\p{L}-]+)`
/** What the renderer reads, and what only says how it looks. */
const READ_STATES = [
  /^$|^%%|^\}$|^(?:direction|classDef|class|style|linkStyle|accTitle|accDescr)\b/,
  /^state\s+(?:"[^"]+"\s+as\s+)?[\w\p{L}]+\s*\{$/u,
  /^state\s+"[^"]+"\s+as\s+[\w\p{L}]+$/u,
  /^state\s+[\w\p{L}-]+\s*(?:<<\w+>>)?$/u,
  new RegExp(`^${STATE}\\s*-->\\s*${STATE}(?:\\s*:\\s*.+)?$`, 'u'),
  /^[\w\p{L}-]+\s*:\s*.+$/u,
]

/** `state Paid` alone as `Paid : Paid`: the renderer knows a state only from an arrow or from its words. */
export function plainStates(lines: string[]): string[] {
  return lines.map(line => line.replace(/^(\s*)state\s+([\w\p{L}-]+)\s*$/u, '$1$2 : $2'))
}

/** The first statement of a state diagram that would not be in the drawing, or null. */
export function unreadOfStates([, ...statements]: string[]): string | null {
  return statements.map(line => line.trim()).find(line => !READ_STATES.some(known => known.test(line))) ?? null
}
