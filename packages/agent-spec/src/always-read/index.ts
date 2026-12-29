/**
 * The texts that an agent reads at every call (LIB-3, docs/agents/shared-texts.md): how they stand in its instructions, and how much room they
 * take there. The Runtime, the check and the pages of Studio read it here, so all of them say the same.
 */
import { characterCount, PACKAGE_LIMITS } from '../schema/index.ts'
import { type FileBeside, filesInWords } from '../skills/files.ts'
import { aboutTokens } from './tokens.ts'

export { aboutTokens } from './tokens.ts'

export interface AlwaysReadText {
  name: string
  body: string
  /** What stands beside the text in the folder of its skill. The agent hears of these files, and opens one when the text says so. */
  files?: readonly FileBeside[]
}
/** How the two tools for skills are called in this step. `programs`: null when no program can be started. */
export interface SkillTools {
  read: string
  programs: string | null
}
/** What they are called when no other tool of the agent has such a name. */
export const SKILL_TOOLS = { read: 'read-skill', programs: 'run-skill-program' } as const

const ABOUT =
  'These texts hold for each of your tasks, in this order. They are a part of your instructions, and nobody has to ask you to follow them. ' +
  'Where your own instructions further down say something else, those hold.'

/** What stands before everything else in the instructions, or an empty text when there is nothing that the agent always reads. */
export function alwaysReadWords(texts: readonly AlwaysReadText[], tools: SkillTools = SKILL_TOOLS): string {
  if (texts.length === 0) return ''
  const blocks = texts.map((text) => blockOf(text, tools))
  return `# What you always know\n\n${ABOUT}\n\n${blocks.join('\n\n')}`
}

const blockOf = ({ name, body, files = [] }: AlwaysReadText, { read, programs }: SkillTools): string =>
  `<text name="${name}">\n${body.trim()}${files.length === 0 ? '' : `\n\n${filesInWords(files, { reads: `the tool "${read}"`, runs: programs })}`}\n</text>`

export interface RoomOfText {
  id: string
  /** Of the text itself, as the limit counts them. */
  characters: number
  /** About so many tokens, with what stands around the text. */
  tokens: number
}
export interface RoomTaken {
  texts: RoomOfText[]
  characters: number
  /** What each call of the model reads more than without these texts, about. */
  tokens: number
}

/** How much room these texts take. A name without a text takes none. */
export function roomOf(names: readonly string[], textOf: (name: string) => Omit<AlwaysReadText, 'name'> | undefined): RoomTaken {
  const texts = names.flatMap((name) => {
    const text = textOf(name)
    return text === undefined ? [] : [{ ...text, name }]
  })
  const rooms = texts.map((text) => ({ id: text.name, characters: characterCount(text.body), tokens: aboutTokens(`${blockOf(text, SKILL_TOOLS)}\n\n`) }))
  return { texts: rooms, characters: rooms.reduce((all, one) => all + one.characters, 0), tokens: texts.length === 0 ? 0 : aboutTokens(alwaysReadWords(texts)) }
}

export type AlwaysReadStanding = 'fits' | 'much' | 'too_much'
/** Over the limit, over half of it, or neither. */
export const standingOf = ({ characters }: Pick<RoomTaken, 'characters'>): AlwaysReadStanding =>
  characters > PACKAGE_LIMITS.alwaysReadText ? 'too_much' : characters * 2 > PACKAGE_LIMITS.alwaysReadText ? 'much' : 'fits'
