/**
 * Transcript files (DRD-14): WebVTT (`.vtt`), which Teams, Zoom and Webex write, and SubRip (`.srt`). They hold what was said
 * line by line, each with its time; `transcript-text.ts` writes them as blocks with the time and the speaker.
 *
 * Who speaks stands in one of these places:
 * - Teams, and WebVTT itself: `<v Anna Schmidt>Good morning.</v>`. A line without it has a speaker nobody named.
 * - Webex: beside the number of the line, `12 "Anna Schmidt" (3482190)`.
 * - Zoom and most `.srt` files: `Anna Schmidt: Good morning.` That is taken for a name when a good part of the lines begin so,
 *   as a sentence can begin with a word and a colon too. A line without one goes on with the speaker before.
 *
 * Lines whose times overlap stand in the order they begin. What captions repeat of the line before, to let the text roll, is
 * there once. A file without a single time is given back as the text it is.
 */
import { transcriptMarkdown, type SpokenLine } from './transcript-text.ts'

const TIME = String.raw`((?:\d{1,6}:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?)`
/** Programs for letters make one sign of the arrow, or of its two dashes. */
const TIMING = new RegExp(String.raw`^\s*${TIME}\s*(?:(?:--|[–—])>|→)\s*${TIME}(?:\s.*)?$`)

/** `01:02:03.450`, `02:03,450` or `62:03` as seconds. */
function secondsOf(time: string): number {
  return time
    .replace(',', '.')
    .split(':')
    .reduce((sum, part) => sum * 60 + Number(part), 0)
}

interface Cue {
  start: number
  end: number
  /** The line above the time: a number, or whatever the program writes there. */
  id: string
  lines: string[]
}

/** What stands above a time and is surely nothing that somebody says: a number, or the long one of Teams. */
const LINE_ID = /^\s*(?:\d+|[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}(?:\/[\d-]+)?)\s*$/i

/** The lines of the file. Where each second one is empty, a program doubled the line ends on the way. */
function linesOf(text: string): string[] {
  // what closes a file of DOS, or fills it up, is nothing that somebody said
  let end = text.length
  while (end > 0 && /[\0\x1a\s]/.test(text[end - 1]!)) end -= 1
  const lines = text.slice(0, end).split(/\r\n|\r|\n/)
  const first = lines.findIndex((line) => line.trim() !== '')
  const own = lines.slice(Math.max(0, first))
  return own.length > 2 && own.every((line, i) => i % 2 === 0 || line.trim() === '') ? own.filter((_, i) => i % 2 === 0) : own
}

/** The lines of the file with their times, in their order. `isVtt`: an empty line ends one; `.srt` files are found with empty lines anywhere. */
function cuesOf(text: string, isVtt: boolean): Cue[] {
  const cues: Cue[] = []
  /** The line right above, which names the next one when a time follows. */
  let above = ''
  let open: Cue | null = null
  const lines = linesOf(text)
  // without any empty line, which some programs take away, a number tells as in a `.srt` file where the next one begins
  const endsEmpty = isVtt && lines.some((line) => line.trim() === '')
  for (const line of lines) {
    const timing = TIMING.exec(line)
    if (timing) {
      const isId: boolean = endsEmpty ? open === null : LINE_ID.test(above)
      // there it stands where the text before it could go on
      if (!endsEmpty && isId) cues.at(-1)?.lines.pop()
      const start = secondsOf(timing[1]!)
      open = { start, end: Math.max(start, secondsOf(timing[2]!)), id: isId ? above.trim() : '', lines: [] }
      cues.push(open)
      above = ''
      continue
    }
    if (line.trim() === '') {
      if (endsEmpty) {
        open = null
        above = ''
      }
      continue
    }
    above = line
    open?.lines.push(line)
  }
  return cues
}

/** The tags of WebVTT and the ones `.srt` files borrow from HTML, and SubStation's `{\an8}`. */
const TAGS = /<\/?(?:c|i|b|u|s|ruby|rt|lang|v|font|span|br)(?=[\s.>/])[^<>]*>|<\d[\d:.]*>|\{\\[^{}]*\}/gi
const ENTITIES: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', nbsp: ' ', quot: '"', apos: "'", '#39': "'", lrm: '', rlm: '' }
const plain = (text: string) =>
  text
    .replace(TAGS, '')
    .replace(/&(amp|lt|gt|nbsp|quot|apos|#39|lrm|rlm);/g, (_, name: string) => ENTITIES[name]!)
    .replace(/\s+/g, ' ')
    .trim()

/** Lines that a rolling caption shows again: those the one before ended with, while it was still there. */
function withoutRepeated(cues: readonly Cue[]): Cue[] {
  let before: Cue | null = null
  return cues.map((cue) => {
    const last: Cue | null = before
    before = cue
    if (!last || cue.start > last.end + 0.1) return cue
    const shown = last.lines.map((l) => plain(l)).filter((l) => l !== '')
    const own = cue.lines.filter((l) => plain(l) !== '')
    let same = Math.min(shown.length, own.length)
    while (same > 0 && !own.slice(0, same).every((l, i) => plain(l) === shown[shown.length - same + i])) same -= 1
    return same === 0 ? cue : { ...cue, lines: own.slice(same) }
  })
}

const VOICE = /<v(?:\.[^\s<>]*)?(?:\s([^<>]*))?>/gi

/** What each voice says in a line that has them. */
function voicesOf(text: string): Array<{ speaker: string | null; text: string }> {
  const parts: Array<{ speaker: string | null; text: string }> = []
  let from = 0
  let speaker: string | null = null
  for (const tag of text.matchAll(VOICE)) {
    parts.push({ speaker, text: text.slice(from, tag.index) })
    speaker = plain(tag[1] ?? '') || null
    from = tag.index + tag[0].length
  }
  // what stands after the end of a voice is nobody's
  return [...parts, { speaker, text: text.slice(from) }].flatMap((part) => {
    const end = part.text.search(/<\/v>/i)
    return end === -1 ? [part] : [{ ...part, text: part.text.slice(0, end) }, { speaker: null, text: part.text.slice(end) }]
  })
}

/** Webex writes the speaker beside the number of the line. */
const NAMED_ID = /^\d+\s+"([^"]+)"/
/** A name before a colon: at most five words that begin with a letter. */
const LABEL = /^\s*(?:>>\s*|-\s+)?[[(]?(\p{L}[\p{L}\p{M}\p{N}.,'’()&/_-]{0,39}(?: [\p{L}\p{M}\p{N}.,'’()&/_-]{1,40}){0,4}?)[\])]?\s?(?::\s+|：\s*)(?=\S)/u
/** The part of the lines that must begin with a name before one is taken for it. */
const LABELLED = 1 / 4

function spokenLines(cues: readonly Cue[]): SpokenLine[] {
  const said = cues.map((cue) => ({ ...cue, text: cue.lines.join('\n') })).filter((cue) => plain(cue.text) !== '')
  const times = ({ start, end }: Cue) => ({ start, end })
  if (said.some((cue) => cue.text.search(VOICE) !== -1)) {
    return said.flatMap((cue) => voicesOf(cue.text).map((part) => ({ ...times(cue), speaker: part.speaker, text: plain(part.text) })))
  }
  if (said.some((cue) => NAMED_ID.test(cue.id))) {
    return said.map((cue) => ({ ...times(cue), speaker: NAMED_ID.exec(cue.id)?.[1] ?? null, text: plain(cue.text) }))
  }
  const labels = said.map((cue) => LABEL.exec(plain(cue.text)))
  if (labels.filter((label) => label !== null).length < said.length * LABELLED) return said.map((cue) => ({ ...times(cue), speaker: null, text: plain(cue.text) }))
  let speaker: string | null = null
  return said.map((cue, i) => {
    const label = labels[i]
    if (label) speaker = label[1]!
    return { ...times(cue), speaker, text: plain(cue.text).slice(label?.[0].length ?? 0) }
  })
}

/** What was said, in its order; empty for a text without a single time. */
export function spokenOf(text: string, contentType: string): SpokenLine[] {
  return spokenLines(withoutRepeated(cuesOf(text, contentType === 'text/vtt').sort((a, b) => a.start - b.start)))
}

/** A `.vtt` or `.srt` file as Markdown. */
export function convertTranscript(text: string, contentType: string): string {
  if (cuesOf(text, contentType === 'text/vtt').length === 0) return text.replace(/^\s*WEBVTT[^\n]*\n?/, '').trim()
  return transcriptMarkdown(spokenOf(text, contentType))
}
