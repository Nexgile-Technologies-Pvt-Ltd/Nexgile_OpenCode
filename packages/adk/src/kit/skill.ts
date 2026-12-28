/** Skills in code: a text that a model reads when it needs it, with the files that belong to it (docs/agents/skills.md). */
import { samePaths, wordsOf } from '@nexgile/agent-spec/files'
import type { SkillEntry } from './agent.ts'
import { DescriptionError, inWords, isGroup, makeEntry, needs, only, said } from './entry.ts'

export interface SkillSpec {
  /** When this know-how is needed. The model decides by it whether to read the text. */
  description: string
  /** The text, in Markdown. It names the files that are needed, by their path: `references/tone.md`. */
  body: string
  /**
   * The files beside the text, by their path in the folder of the skill. A file of its own:
   * `{ 'assets/paper.png': readFileSync(new URL('./paper.png', import.meta.url)) }`. Bytes stay as they are, and the lines of a text end as
   * everywhere in a package.
   */
  files?: { readonly [path: string]: string | Uint8Array }
  /** Under which licence it may be used. For people. */
  license?: string
  /** What it needs where it is used, in the words of its author. For people. */
  compatibility?: string
  /** What its author keeps beside it, such as an own version. For people. */
  metadata?: { readonly [name: string]: string }
  /** What other programs may let a model use without a question. It gives no right here. */
  allowedTools?: string
}

/**
 * Know-how that a model reads when it needs it: the folder `skills/<name>` with its `SKILL.md`.
 *
 * @example
 * export const refundLetters = skill('refund-letters', { description: 'How customers write about refunds.', body: '# Letters\n\nA customer may name the invoice …' })
 *
 * @example
 * export const claimLetters = skill('claim-letters', {
 *   description: 'How we answer a claim.', body: '# Claims\n\nThe tone stands in references/tone.md.',
 *   files: { 'references/tone.md': '# Our tone\n\nSay sorry in the first sentence.\n' },
 * })
 */
export function skill(name: string, spec: SkillSpec): SkillEntry {
  return makeEntry('skills', name, {}, (compiler) => {
    needs(spec, 'description', 'body')
    only(spec, 'A skill', ['description', 'body', 'files', 'license', 'compatibility', 'metadata', 'allowedTools'])
    const { description, body, files = {}, license, compatibility, metadata, allowedTools } = spec
    if (!isGroup(files) || files instanceof Uint8Array) throw new DescriptionError(`"files" holds the files of the skill by their path: { 'references/tone.md': '# Our tone' }. This is ${inWords(files)}.`)
    for (const [path, content] of Object.entries(files)) {
      if (typeof content !== 'string' && !(content instanceof Uint8Array)) throw new DescriptionError(`The file "${path}" of a skill is a text, or the bytes that readFileSync() gives. This is ${inWords(content)}.`)
      compiler.file(path, typeof content === 'string' ? content.replaceAll('\r\n', '\n') : wordsOf(content))
    }
    const [same] = samePaths(Object.keys(files))
    if (same) throw new DescriptionError(`The files "${same.other}" and "${same.path}" of a skill are one file on Windows and macOS. Give one of them another name.`)
    return said({ name, description, license, compatibility, metadata: metadata && { ...metadata }, 'allowed-tools': allowedTools, body })
  })
}
