/** What an agent hears when it has taken the values of one thing out of several papers of a scan (#2215). `gateway/papers.ts` finds that. */
import { pagesOfDocument } from '@nexgile/agent-spec/documents'
import type { OutOfPapers } from '../contracts/index.ts'

/** By their pages alone: what a paper calls itself is a text of somebody outside. */
export const wherePapers = ({ parts }: OutOfPapers): string =>
  `${parts.length} documents that lie one behind the other in the same file: ${parts.map((part) => `${part.paths.map((path) => `"${path.slice(1)}"`).join(', ')} on ${pagesOfDocument(part)}`).join('; ')}`

/** Of its answer, which the steps behind it use as it stands. */
export const answerOfSeveral = (papers: OutOfPapers): string =>
  `The values of your answer stand in ${wherePapers(papers)}. Take them all from one of these documents, and say in your answer, where it has room for that, which ones are left. When they belong together all the same, give the same answer again.`
