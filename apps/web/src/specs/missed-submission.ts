/** A form of Specs whose person is on another page when the answer says no: the corner names the page on which they sent it, says why, and leads back (`notifications/left-behind.ts`). */
import i18n from 'i18next'
import { tellMissed, type Pressed } from '../notifications/left-behind'
import { codeOf, wasDoneUnread } from '../shell/errors'
import { sessionStore } from '../shell/session'
import { spaceWording } from '../shell/space-wording'
import { specsProblem } from './specs-errors'

export function tellMissedSubmission({ to, page }: Pick<Pressed, 'to' | 'page'>, error: unknown): void {
  const problem = specsProblem(error)
  // the sign-in that ended says itself what happens next
  if (problem.silent) return
  const isUnanswered = ['network', 'timeout'].includes(codeOf(error) ?? '') || wasDoneUnread(error)
  const slug = /^\/o\/([^/]+)/.exec(to)?.[1]
  const space = sessionStore.snapshot().session?.memberships.find((one) => encodeURIComponent(one.slug) === slug)
  tellMissed({
    title: i18n.t(isUnanswered ? 'web.common.leftBehind.noAnswerOnPage' : 'web.common.leftBehind.refusedOnPage', { page }),
    why: isUnanswered ? i18n.t('web.common.leftBehind.noAnswerHint') : i18n.t(problem.key, { ...problem.values, ...spaceWording(space) }),
    open: i18n.t('web.common.leftBehind.open'),
    to,
  })
}
