/** What an agent hears when a letter of it says that something stands otherwise than a record says it. */
import { saysHowItStands, type StandsKind } from '@nexgile/agent-spec/how-it-stands'
import type { WrittenText } from '@nexgile/agent-spec/unfinished'

export interface SaidOtherwise {
  kind: StandsKind
  /** The field in which it stands: `/text`. Empty for an answer that is one text. */
  path: string
  written: string
  /** The field of the record and what stands in it. Null: it was read with the access of a person. An empty value: nothing stands in it. */
  field: string | null
  value: string | null
  /** When the record was read. Null: the work began with it. */
  readAt: string | null
}

const lineOf = ({ path, written, field, value }: SaidOtherwise): string => {
  const record = field === null ? 'What you have read says something else.' : value === null || value === '' ? `What you have read says something else: "${field}" is empty.` : `What you have read says something else: "${field}" is “${value}”.`
  return `- ${path === '' ? '' : `"${path.slice(1)}" says: `}“${written}” ${record}`
}
const WHAT_NOW = 'Write how it stands there, in words that whoever reads it understands, and promise nothing that the record does not say. When you are not sure what the field means, or it can have changed since, read the record once more.'

/** When the text of its action says so. */
export const tellStandsOtherwise = (all: readonly SaidOtherwise[]): string =>
  `The text of this action says how something stands, and the record says otherwise:\n${all.map(lineOf).join('\n')}\nNothing has happened. ${WHAT_NOW} When it has to stand there all the same, ask for the same again: a person then decides.`
/** The same of its answer. */
export const answerStandsOtherwise = (all: readonly SaidOtherwise[]): string =>
  `Your answer says how something stands, and the record says otherwise:\n${all.map(lineOf).join('\n')}\n${WHAT_NOW} Write the whole answer again. When you are sure of it, give the same answer again.`

/** Whether a text says something of the kind at all, before anything is looked up. */
export const saysHow = (texts: readonly WrittenText[]): boolean => texts.some(({ text, isTemplate }) => !isTemplate && saysHowItStands(text).length > 0)
