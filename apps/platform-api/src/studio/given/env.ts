/** What the services of given projects share (LIB-4). */
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { Notifier } from '../../notifications/notify.ts'
import { studioEnv } from '../env.ts'
import type { StudioEnv } from '../projects/service.ts'

/** The owner of the product switches the whole way on with it. The group's own switch counts as well. */
export const GIVEN_FLAG = 'studio.given_projects'

export interface GivenEnv extends StudioEnv {
  notifier: Notifier
}
export const givenEnv = (deps: Pick<AppDeps, 'auditSink' | 'db' | 'flags' | 'notifier' | 'now'>): GivenEnv => ({ ...studioEnv(deps), notifier: deps.notifier })

/** Whether projects of other organisations are there for this one. Without anybody who checks there is no such way, whatever the switch says. */
export const givenIsOn = ({ config, flags }: Pick<AppDeps, 'config' | 'flags'>, who: { orgId: string; userId?: string | null }): boolean =>
  config.givenCheckers.length > 0 && flags.isEnabled(GIVEN_FLAG, who) && flags.isEnabled('studio.gaps.lib', who)

export const noGiven = () => new ApiError('not_found', 'This is not in the store.')
export const noGivenVersion = () => new ApiError('not_found', 'The store has no such version of it.')
export const conflict = (reason: string, message: string, more: Record<string, unknown> = {}) => new ApiError('conflict', message, { details: { reason, ...more } })
