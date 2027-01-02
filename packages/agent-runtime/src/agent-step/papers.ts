/** What an agent hears when it has taken the values of one thing out of several papers of a scan, and which of them it has done nothing with (#2215). `gateway/papers.ts` finds that. */
import { pagesOfDocument } from '@nexgile/agent-spec/documents'
import type { DataSchema } from '@nexgile/agent-spec/schema'
import type { OutOfPapers, PagesOfPaper, PapersLeft } from '../contracts/index.ts'

/** By their pages alone: what a paper calls itself is a text of somebody outside. */
export const wherePapers = ({ parts }: OutOfPapers): string =>
  `${parts.length} documents that lie one behind the other in the same file: ${parts.map((part) => `${part.paths.map((path) => `"${path.slice(1)}"`).join(', ')} on ${pagesOfDocument(part)}`).join('; ')}`

/** Of its answer, which the steps behind it use as it stands. */
export const answerOfSeveral = (papers: OutOfPapers): string =>
  `The values of your answer stand in ${wherePapers(papers)}. Take them all from one of these documents, and say in your answer, where it has room for that, which ones are left. When they belong together all the same, give the same answer again.`

/** More of them say nothing more. */
const MOST_NAMED = 40
const listed = (all: readonly PagesOfPaper[]): string => `${all.slice(0, MOST_NAMED).map(pagesOfDocument).join('; ')}${all.length > MOST_NAMED ? `; and ${all.length - MOST_NAMED} more` : ''}`

/** Behind the answer of an action: five invoices lie in the scan, and one of them is booked now. Null: something was done with each. */
export const leftAfterAction = ({ documents, used, left }: PapersLeft): string | null =>
  left.length === 0 ? null : `Its values stand on ${listed(used)} of a file that holds ${documents} documents, one behind the other. Nothing was done yet with ${left.length} of them: ${listed(left)}. ` +
    'Go on with those that belong to your task, and say in your answer which ones you leave, and why.'

/** An answer that has a list for them, and lacks some. */
export const leftInAnswer = ({ documents, left }: PapersLeft): string =>
  `The file holds ${documents} documents, one behind the other, and your answer has nothing out of ${left.length} of them: ${listed(left)}. When they belong to your task, put them into your answer too. When they do not, give the same answer again.`

/** Whether an answer has room for more than one of them. */
export const hasList = (schema: DataSchema): boolean =>
  schema.type === 'array' ? holdsValues(schema.items) : schema.type === 'object' && Object.values(schema.properties).some(hasList)
/** A list of remarks or of files has no room for an invoice. */
const holdsValues = (schema: DataSchema): boolean => schema.type === 'object'
