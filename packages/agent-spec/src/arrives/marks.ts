/**
 * Signs of Markdown that nobody turns into anything (docs/agents/as-it-arrives.md): "**Your lamp** is on its way", and whoever gets it as an email or on a
 * telephone reads the stars. A model writes them without being asked. Only signs that no person writes in a letter: a list with "-", "****1234", "2 * 3",
 * "# 4711" and a word between two stars, as chat programs for telephones write it, are right as they stand.
 */
import { withoutOlder } from '../unfinished/index.ts'

/** `of`: what its writer meant. */
export type MarkKind = 'bold' | 'heading' | 'link' | 'table' | 'code' | 'box' | 'struck' | 'tag'
export interface Mark {
  of: MarkKind
  written: string
  start: number
}

const FIND: ReadonlyArray<readonly [MarkKind, RegExp]> = [
  // ![Lamp](https://…) and [Track it](https://…)
  ['link', /!?\[[^\]\n]{1,300}\]\((?:https?:\/\/|mailto:|tel:|www\.)[^\s)]{1,2000}(?:\s"[^"\n]{0,200}")?\)/giu],
  ['bold', /(?<![*\p{L}\d\\])(\*\*\*?)(?![\s*])[^*\n]{0,400}?[^\s*]\1(?![*\d])/gu],
  ['bold', /(?<![_\p{L}\d\\/.])(__)(?=\p{L})[^_\n]{0,400}?[^\s_]__(?![_\p{L}\d]|\.\p{L})/gu],
  ['heading', /(?<=^|\n)[ ]{0,3}(?:#{2,6}[ \t]+\S[^\n]{0,200}|#[ \t]+\p{L}[^\n]{0,200}(?=\n[ \t]*\n))/gu],
  ['table', /(?<=^|\n)[ \t]*\|?[^\n|]*\|[^\n]*\n[ \t]*\|?[ \t]*:?-{3,}:?[ \t]*(?:\|[ \t]*:?-{3,}:?[ \t]*)+\|?(?=\n|$)/gu],
  ['code', /(?<=^|\n)[ \t]*(?:`{3}|~{3})[^\n]{0,40}(?=\n)/gu],
  ['code', /(?<![`\p{L}\d\\])`(?![\s`])[^`\n]{0,200}?[^\s`]`(?![`\p{L}\d])|(?<![`\p{L}\d\\])`[^\s`]`(?![`\p{L}\d])/gu],
  ['box', /(?<=^|\n)[ \t]*[-*+][ \t]+\[[ xX]\][ \t]+(?=\S)[^\n]{0,80}/gu],
  ['struck', /(?<![~\p{L}\d])~~(?![\s~])[^~\n]{1,300}?~~(?![~\p{L}\d])/gu],
]
/** In a text message there is no page either. In an email these can be right: its body can be a page. */
const TAG: readonly [MarkKind, RegExp] = ['tag', /<(?:br|hr)[ \t]*\/?>|<(b|strong|i|em|u|p|ul|ol|li|h[1-6]|div|span|a)(?:[ \t][^<>\n]{0,300})?>[^<]{0,400}(?:<\/\1>|(?=<))/giu]

/** The first of each kind, in the order in which they stand there. `hasTags`: a tag such as `<b>` stays as it is there too. */
export function marksIn(text: string, { hasTags = false }: { hasTags?: boolean } = {}): Mark[] {
  // what somebody else has written and is quoted there, they have written so
  const own = withoutOlder(text).replace(/(?<=^|\n)[ \t]*>[^\n]*/gu, (line) => ' '.repeat(line.length))
  const all: Mark[] = []
  for (const [of, finds] of hasTags ? [...FIND, TAG] : FIND) {
    if (all.some((one) => one.of === of)) continue
    for (const found of own.matchAll(finds)) {
      // the stars in `**…**` inside of a table or of a link belong to it, and two kinds can begin at the same place
      if (all.some(({ start, written }) => found.index >= start && found.index < start + written.length)) continue
      all.push({ of, written: found[0].trim(), start: found.index + (found[0].length - found[0].trimStart().length) })
      break
    }
  }
  return all.sort((a, b) => a.start - b.start)
}
