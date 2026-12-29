/**
 * A transcript as Markdown (DRD-14), the same for a transcript file (`transcript.ts`) and for one written from a recording
 * (`recordings/`): blocks of what was said, each under a heading with the time it begins and who speaks in it.
 *
 *     ## 00:12:30 Anna Schmidt, Ben Weber
 *
 *     **Anna Schmidt** (00:12:30): How long may a customer keep a parcel?
 *
 *     **Ben Weber** (00:12:36): 14 days.
 *
 * What one person says in a row is one turn. Short turns share a block, so that an answer is found with its question; a long
 * one is cut, so that a place found in it is never far from the time that stands above it. In a block of one person the
 * heading names them, and the text stands without a name. After a long pause the words get a time of their own: a turn ends
 * with it, and so does a block that has no time but the one in its heading.
 */

export interface SpokenLine {
  /** Seconds from the beginning. */
  start: number
  end: number
  /** The name or label; null when nobody said who speaks. */
  speaker: string | null
  text: string
}

/** A block ends once it has this much text or this much time in it. */
export const BLOCK_CHARS = 900
export const BLOCK_SECONDS = 120
/** Nobody speaks for so long: what comes then has a time of its own. */
export const PAUSE_SECONDS = 10
/**
 * So much is said in a second by somebody who speaks fast; most say 13 to 16. Where a block has no time but its own, the place of a
 * sentence in it tells about when it was said, and with this rather too early than too late: who plays it from there hears it whole.
 */
const CHARS_A_SECOND = 17
/** A sign of Chinese, Japanese or Korean is a syllable: it takes as long as about three letters. */
const SYLLABLES = /[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}\p{scx=Hangul}]/gu
/** What stands for a speaker nobody named, beside others who are named. */
export const UNKNOWN_SPEAKER = 'Unknown speaker'
export const SPEAKER_NAME_MAX_CHARS = 80
/** Names in a heading, which `sectionsOf` cuts at 200 characters. */
const HEADING_NAMES_CHARS = 150

/** `00:12:30`; the hours have two digits or more. */
export function clock(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds))
  return [Math.floor(whole / 3600), Math.floor(whole / 60) % 60, whole % 60].map((n) => String(n).padStart(2, '0')).join(':')
}

/** A time of a recording as a person reads it: `12:36`, and `1:02:03` after the first hour. */
export function clockOf(second: number): string {
  const [hours, minutes, seconds] = [Math.floor(second / 3600), Math.floor((second % 3600) / 60), second % 60]
  const two = (n: number) => String(n).padStart(2, '0')
  return hours > 0 ? `${hours}:${two(minutes)}:${two(seconds)}` : `${minutes}:${two(seconds)}`
}

/** A name as one short line without the signs that mean something in Markdown; empty when nothing is left. */
export function speakerName(name: string): string {
  const line = name.replace(/[*_`<>#|[\]\\]/g, '').replace(/[\p{Cc}\p{Zl}\p{Zp}\s]+/gu, ' ').trim()
  return Array.from(line).slice(0, SPEAKER_NAME_MAX_CHARS).join('').trim()
}

/** What would begin a heading, a list, a quote, a table or code at the start of a paragraph. */
const MARKDOWN_START = /^(?:#{1,6}(?=\s|$)|[-+*>|](?=\s|$)|(?:`{3}|~{3})|(?:-{3,}|={2,})\s*$)/
const paragraph = (text: string) => (MARKDOWN_START.test(text) ? `\\${text}` : text.replace(/^(\d{1,9})([.)])(?=\s)/, '$1\\$2'))
const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim()

interface Turn {
  start: number
  /** When its last words end. */
  end: number
  speaker: string | null
  text: string
}

/** How many seconds it takes at least to say this. */
const secondsToSay = (text: string) => Math.floor((text.length + 2 * (text.match(SYLLABLES)?.length ?? 0)) / CHARS_A_SECOND)

/** What one person says in a row, cut after a pause and where it gets longer than a block. */
function turnsOf(lines: readonly SpokenLine[]): Turn[] {
  const turns: Turn[] = []
  for (const line of lines) {
    const text = oneLine(line.text)
    if (!text) continue
    const speaker = line.speaker === null ? null : speakerName(line.speaker) || null
    // some files have the time at which a line begins alone
    const end = Math.max(line.end, line.start + secondsToSay(text))
    const last = turns.at(-1)
    if (last && last.speaker === speaker && last.text.length < BLOCK_CHARS && line.start - last.start < BLOCK_SECONDS && line.start - last.end < PAUSE_SECONDS) {
      last.text += ` ${text}`
      last.end = Math.max(last.end, end)
    } else turns.push({ start: line.start, end, speaker, text })
  }
  return turns
}

function blocksOf(turns: readonly Turn[]): Turn[][] {
  const blocks: Turn[][] = []
  let chars = 0
  for (const turn of turns) {
    const block = blocks.at(-1)
    // among several voices each turn has its time
    const isAfterPause = block !== undefined && turn.start - block.at(-1)!.end >= PAUSE_SECONDS && block.every((t) => t.speaker === turn.speaker)
    if (block && !isAfterPause && chars + turn.text.length <= BLOCK_CHARS && turn.start - block[0]!.start < BLOCK_SECONDS) {
      block.push(turn)
      chars += turn.text.length
    } else {
      blocks.push([turn])
      chars = turn.text.length
    }
  }
  return blocks
}

/** The names of a block in the order they speak, as many as a heading has room for. */
function namesOf(block: readonly Turn[]): string {
  const names = [...new Set(block.map((t) => t.speaker).filter((s) => s !== null))]
  let shown = names.length
  while (shown > 1 && names.slice(0, shown).join(', ').length > HEADING_NAMES_CHARS) shown -= 1
  return `${names.slice(0, shown).join(', ')}${shown < names.length ? ', …' : ''}`
}

function written(blocks: ReadonlyArray<readonly Turn[]>): string {
  return blocks
    .map((block) => {
      const heading = `## ${clock(block[0]!.start)} ${namesOf(block)}`.trimEnd()
      const isAlone = block.every((t) => t.speaker === block[0]!.speaker)
      const said = block.map((t) => (isAlone ? paragraph(t.text) : `**${t.speaker ?? UNKNOWN_SPEAKER}** (${clock(t.start)}): ${t.text}`))
      return `${heading}\n\n${said.join('\n\n')}\n`
    })
    .join('\n')
}

/** The lines, in the order they begin, as Markdown; empty when nothing is said. */
export function transcriptMarkdown(lines: readonly SpokenLine[]): string {
  return written(blocksOf(turnsOf([...lines].sort((a, b) => a.start - b.start))))
}

// ── the way back, to name the speakers ──────────────────────────────────

const HEADING = /^## (\d{2,}:\d{2}:\d{2})(?: (.*))?$/
const TURN = /^\*\*(.+?)\*\* \((\d{2,}:\d{2}:\d{2})\): (.*)$/

/** Each place in `markdown` that names who speaks: the line, the label and the text that follows it there. */
function* placesOf(lines: readonly string[]): Generator<{ line: number; at: string; label: string; text: string; isHeading: boolean }> {
  for (let i = 0; i < lines.length; i++) {
    const turn = TURN.exec(lines[i]!)
    if (turn) {
      yield { line: i, label: turn[1]!, at: turn[2]!, text: turn[3]!, isHeading: false }
      continue
    }
    const heading = HEADING.exec(lines[i]!)
    if (!heading?.[2]) continue
    // the turns under it say who speaks; without them the heading does
    const text = lines[i + 2] ?? ''
    if (!TURN.test(text)) yield { line: i, label: heading[2], at: heading[1]!, text, isHeading: true }
  }
}

export interface TranscriptSpeaker {
  label: string
  /** How often this person speaks. */
  turns: number
  /** Where they speak for the first time. */
  at: string
  /** What they say in their longest turn, to know them by. */
  example: string
}

/** Who speaks in a transcript, in the order they begin; empty for any other Markdown. */
export function speakersIn(markdown: string): TranscriptSpeaker[] {
  const found = new Map<string, TranscriptSpeaker>()
  for (const { label, at, text } of placesOf(markdown.split('\n'))) {
    const known = found.get(label)
    if (!known) found.set(label, { label, turns: 1, at, example: text })
    else {
      known.turns += 1
      if (text.length > known.example.length) known.example = text
    }
  }
  return [...found.values()]
}

/** The transcript with other names for its speakers (`names`: from the label that stands there). Two labels with one name become one speaker. */
export function withSpeakerNames(markdown: string, names: ReadonlyMap<string, string>): string {
  const lines = markdown.split('\n')
  const named = (label: string) => names.get(label) ?? label
  const places = [...placesOf(lines)]
  for (const place of places) lines[place.line] = place.isHeading ? `## ${place.at} ${named(place.label)}` : `**${named(place.label)}** (${place.at}): ${place.text}`
  // the headings above several turns name those who speak in them
  let heading: number | null = null
  let turns: Turn[] = []
  const close = () => {
    const time = heading === null ? null : HEADING.exec(lines[heading]!)
    if (time && turns.length > 0) lines[heading!] = `## ${time[1]!} ${namesOf(turns)}`
  }
  for (let i = 0; i < lines.length; i++) {
    const turn = TURN.exec(lines[i]!)
    if (turn) turns.push({ start: 0, end: 0, speaker: turn[1] === UNKNOWN_SPEAKER ? null : turn[1]!, text: '' })
    else if (HEADING.test(lines[i]!)) {
      close()
      heading = i
      turns = []
    }
  }
  close()
  return lines.join('\n')
}

// ── the way back, to say who said a sentence and when ───────────────────

/** Whether a heading is one of a transcript's blocks, as an SQL pattern: the time, and who speaks. */
export const BLOCK_HEADING_SQL = '^[0-9]{2,}:[0-9]{2}:[0-9]{2}( |$)'
/** The heading of such a block with its time alone; every other heading as it is. */
export const headingWithoutName = (heading: string): string => heading.replace(/^(\d{2,}:\d{2}:\d{2}) [\s\S]*$/, '$1')
/** So much of a sentence finds the turn it begins in, where it goes on in the next one. */
const BEGINNING_CHARS = 40

/** The same as a source has it that names the whole line: its words are without the marks of Markdown. */
const TURN_IN_WORDS = /^(?:\*\*)?(\S.{0,119}?)(?:\*\*)? \((\d{2,}:\d{2}:\d{2})\): ([\s\S]*)$/

const comparable = (text: string) => oneLine(text.replace(/[\\*_`]/g, '')).toLowerCase()
const secondsOf = (time: string) => time.split(':').reduce((sum, part) => sum * 60 + Number(part), 0)
const known = (label: string | undefined) => (label === undefined || label === '' || label === UNKNOWN_SPEAKER ? null : label)

/** Who speaks in a block with more than one voice, when, and the words; a turn that was cut in two goes on in a line of its own. */
function turnsIn(text: string): Array<{ speaker: string; time: string; words: string }> {
  const turns: Array<{ speaker: string; time: string; words: string }> = []
  for (const line of text.split('\n')) {
    const turn = TURN.exec(line)
    if (turn) turns.push({ speaker: turn[1]!, time: turn[2]!, words: comparable(turn[3]!) })
    else if (turns.length > 0 && line.trim() !== '') turns.at(-1)!.words += ` ${comparable(line)}`
  }
  return turns
}

/** Whether `words` begin with the end of what `turn` says and go on after it. */
const goesOnAfter = (turn: { words: string } | undefined, words: string): boolean => turn !== undefined && turn.words.split(' ').some((_, at, all) => words.startsWith(`${all.slice(at).join(' ')} `))

export interface Said {
  speaker: string | null
  second: number
  /** The sentence without the name and the time that stand before it in the text. */
  words: string
}

/**
 * About when words are said in a block whose paragraphs have no time of their own: `second` is the block's. Up to two minutes may go by in
 * it, which are a long time to listen to for one sentence. `next` is when the block after it begins.
 */
function aboutWhen(second: number, text: string, words: string, next: number): number {
  const said = comparable(text)
  const whole = said.indexOf(words)
  const at = whole === -1 ? said.indexOf(words.slice(0, BEGINNING_CHARS)) : whole
  if (at <= 0 || words === '') return second
  return Math.max(second, Math.min(second + secondsToSay(said.slice(0, at)), second + BLOCK_SECONDS, next - 1))
}

/**
 * Who says `quote` in a block of a transcript, and how many seconds after the beginning: when their turn begins, and in a block of one
 * voice, or in which nobody is named, about when the words are said. `heading` is the block's, without its marks; `text` is what stands
 * under it, null when that is not there any more; `next` is the second at which the block after it begins, where that is known. Null for a
 * heading of any other text. Who says words that are not found in the block is not known, and they are as late as the block.
 */
export function saidIn(heading: string, text: string | null, quote: string, next: number = Infinity): Said | null {
  const block = HEADING.exec(`## ${heading}`)
  if (!block) return null
  const second = secondsOf(block[1]!)
  const turns = turnsIn(text ?? '')
  // one voice alone stands in the heading; without the text, two names look like one with a comma
  if (turns.length === 0) return { speaker: text === null && block[2]?.includes(',') ? null : known(block[2]), second: aboutWhen(second, text ?? '', comparable(quote), next), words: quote }
  const by = (turn: (typeof turns)[number], words = quote): Said => ({ speaker: known(turn.speaker), second: secondsOf(turn.time), words })
  const inTurn = (words: string) => (t: (typeof turns)[number]) => t.words.includes(words.slice(0, BEGINNING_CHARS)) || words.startsWith(t.words)
  const line = TURN_IN_WORDS.exec(quote)
  if (line) {
    // the time finds the turn: the name may be another one today
    const at = turns.findIndex((t) => t.time === line[2] && inTurn(comparable(line[3]!))(t))
    const before = comparable(line[1]!)
    if (at > 0 && before !== comparable(turns[at]!.speaker) && goesOnAfter(turns[at - 1], before)) return by(turns[at - 1]!)
    if (at !== -1) return by(turns[at]!, line[3])
  }
  const words = comparable(quote)
  const found = turns.find((t) => t.words.includes(words)) ?? turns.find((t) => t.words.includes(words.slice(0, BEGINNING_CHARS))) ?? turns.find((t) => words.startsWith(t.words))
  return found ? by(found) : { speaker: null, second, words: quote }
}

/** One paragraph of a block as a page shows it: its words are the characters from `from` to before `to` of the block's text. */
export interface ShownLine {
  second: number
  speaker: string | null
  /** Its words go on from the line before: the time and the name stand there. */
  isGoingOn: boolean
  /** The time is that of the whole block: what `saidIn` says of words in this line may be later. */
  isOfBlock: boolean
  from: number
  to: number
}

/** The lines of a block of a transcript, with the time and the name of each; null for the text under any other heading. */
export function shownLines(heading: string, text: string): ShownLine[] | null {
  const block = HEADING.exec(`## ${heading}`)
  if (!block) return null
  const second = secondsOf(block[1]!)
  const lines: ShownLine[] = []
  let at = 0
  // one voice alone stands in the heading, and so does whoever begins a text that was cut in the middle of a turn
  const hasTurns = text.split('\n').some((line) => TURN.test(line))
  let voice = { second, speaker: hasTurns ? null : known(block[2]) }
  for (const line of text.split('\n')) {
    const end = at + line.length
    const turn = TURN.exec(line)
    if (turn) {
      voice = { second: secondsOf(turn[2]!), speaker: known(turn[1]) }
      lines.push({ ...voice, isGoingOn: false, isOfBlock: false, from: end - turn[3]!.length, to: end })
    } else if (line.trim() !== '') lines.push({ ...voice, isGoingOn: lines.length > 0, isOfBlock: !hasTurns, from: at, to: end })
    at = end + 1
  }
  return lines
}
