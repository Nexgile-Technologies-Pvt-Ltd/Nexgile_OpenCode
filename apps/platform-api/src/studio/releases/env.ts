/** What the services of releases share (STU-8). */
import type { StudioReleaseConflict, StudioReleaseRefusal } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import type { DecryptForOrg, EncryptForOrg } from '../../notifications/email-data.ts'
import type { Notifier } from '../../notifications/notify.ts'
import type { StudioEnv } from '../projects/service.ts'

export interface ReleaseEnv extends StudioEnv {
  encryptForOrg: EncryptForOrg
  decryptForOrg: DecryptForOrg
  notifier: Notifier
  /** Whether the organisation can say who answers for its agents (`studio.gaps.lib`): without it no release asks for that. Whoever turns the part off is not rid of the rule (`FlagService.holds`). */
  namesOwners: (orgId: string) => boolean
  /** Whether the organisation has numbers with one meaning (`studio.gaps.dat`): without it no release looks at their known answers. The same holds here. */
  asksKnownAnswers: (orgId: string) => boolean
  /** Whether the files of a published release can be signed again with the report of newer tests (`studio.gaps.cnx`). */
  signsAgain: (orgId: string) => boolean
  /** Whether the organisation says how bad a finding of a judge is (`studio.gaps.qua`): without it no release is compared with that. */
  saysHowBad: (orgId: string) => boolean
  /** Whether a judge of the organisation can be a program (`studio.gaps.qua` and `studio.gaps.sbx`): then a Runtime sends with the report what judges could look at, so that one can be tried on it. */
  triesPrograms: (orgId: string) => boolean
}

/** 409 of a step of a release. The page reads the reason, and shows what is there now. */
export const refuseStep = (reason: StudioReleaseRefusal, message: string, more: Omit<StudioReleaseConflict, 'reason'> = {}): ApiError =>
  new ApiError('conflict', message, { details: { reason, ...more } satisfies StudioReleaseConflict })
