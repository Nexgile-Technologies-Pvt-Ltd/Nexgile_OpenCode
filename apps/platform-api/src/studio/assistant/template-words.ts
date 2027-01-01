/** A template in words, for the assistant, which cannot open a file of Word, Excel or PowerPoint. A page of HTML and a file of XML are texts, and it reads them too (FIL-4, BLD-5, docs/agents/written-files.md). */
import { readTemplate } from '@nexgile/agent-spec/file-templates'
import { bytesOfWords } from '@nexgile/agent-spec/files'
import { isOfficeKind, kindOfTemplate, partOfPath } from '@nexgile/agent-spec/schema'
import { type Needed, NO_DATA, placesNeeded } from '@nexgile/agent-spec/template-places'
import type { Texts } from '../reading/tasks.ts'

const PROGRAM = { docx: 'Word', xlsx: 'Excel', pptx: 'PowerPoint', html: 'HTML', xml: 'XML' } as const
/** A template has a few dozen places. More of them would take the room that the model has for the files. */
const MOST_PLACES = 200
const MOST_NAMES = 60

export const isTemplate = (path: string): boolean => partOfPath(path)?.part === 'templates' && kindOfTemplate(path) !== null

const names = (some: readonly string[], most: number): string => [...some.slice(0, most), ...(some.length > most ? [`and ${some.length - most} more`] : [])].join(', ')
function placeWords({ name, is, inside }: Needed): string {
  const [all, of] = is === 'part' ? ['for each entry of the list, or only when the value is there', 'uses'] : ['a group', 'with']
  return `- ${name}${is === 'value' ? '' : `: ${all}${inside.length > 0 ? `, ${of} ${names(inside, MOST_NAMES)}` : ''}`}`
}

/** What `with` has to hold for each of these templates. Null: that is none. */
export function templateWords(files: Texts): Array<string | null> {
  return files.map(([path, content]) => {
    const kind = isTemplate(path) ? kindOfTemplate(path) : null
    if (!kind) return null
    const { needed, problems } = placesNeeded(readTemplate(kind, bytesOfWords(content)), NO_DATA, true)
    const [filled, written] = [needed.filter(({ state }) => state !== 'written'), needed.filter(({ state }) => state === 'written')]
    return [
      `${path}: a template of ${PROGRAM[kind]}.${isOfficeKind(kind) ? ' Leave the file as it is.' : ''}`,
      problems.length > 0 && `No file can be written with it before ${isOfficeKind(kind) ? 'a person repairs it' : 'it is repaired'}: ${names(problems.map(({ message }) => message), 5)}`,
      filled.length > 0 ? `"with" of the step or the agent fills:\n${filled.slice(0, MOST_PLACES).map(placeWords).join('\n')}${filled.length > MOST_PLACES ? `\n- and ${filled.length - MOST_PLACES} more` : ''}` : '"with" fills nothing in it.',
      written.length > 0 && `A text in Markdown goes into: ${names(written.map(({ name }) => name), MOST_NAMES)}. An agent writes it, or "with" of a step has it.`,
    ].filter(Boolean).join('\n')
  })
}
