/** Why a service gave nothing for a page. What has to do with the page alone is `PageNotRead`, and everything else goes away by itself or with other settings (`ServiceProblem`). */
import { problemOf, type ServiceAnswer } from '../../../agent-memory/service/http.ts'

export class PageNotRead extends Error {
  override readonly name = 'PageNotRead'
  constructor(
    readonly why: 'too_much' | 'broken',
    message: string,
  ) {
    super(message)
  }
}
/** `said`: the word of the service for it, never one of its sentences. */
export const problemOfPage = (answer: ServiceAnswer, said: string): Error => problemOf(answer, said, 'It does not take the key, or whoever has it may not read pages there')
