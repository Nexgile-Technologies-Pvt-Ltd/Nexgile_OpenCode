/** The words of a handed-over step, the same in the email, on the page of its link and in the preview before it is sent. */
import type { SetupHandoverStepName } from '@nexgile/platform-client'

/** What is asked for, as the subject of the email says it. */
export const ASK_KEYS: Readonly<Record<SetupHandoverStepName, { named: string; anonymous: string; body: string }>> = {
  sign_in: { named: 'web.notifications.email.setup.step_received.subject_sign_in', anonymous: 'web.notifications.email.setup.step_received.subject_sign_in_anonymous', body: 'web.notifications.email.setup.step_received.body_sign_in' },
  git: { named: 'web.notifications.email.setup.step_received.subject_git', anonymous: 'web.notifications.email.setup.step_received.subject_git_anonymous', body: 'web.notifications.email.setup.step_received.body_git' },
  limits: { named: 'web.notifications.email.setup.step_received.subject_limits', anonymous: 'web.notifications.email.setup.step_received.subject_limits_anonymous', body: 'web.notifications.email.setup.step_received.body_limits' },
}
