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
}

/** 409 of a step of a release. The page reads the reason, and shows what is there now. */
export const refuseStep = (reason: StudioReleaseRefusal, message: string, more: Omit<StudioReleaseConflict, 'reason'> = {}): ApiError =>
  new ApiError('conflict', message, { details: { reason, ...more } satisfies StudioReleaseConflict })
