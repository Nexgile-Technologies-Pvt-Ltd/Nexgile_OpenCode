/**
 * AUT-5: who may let a run of a task cost more than its limit says. In a cloud workspace only an owner, like the limits themselves
 * (`automations:setLimits`); without members (the desktop app) the one person that there is.
 */
import type { RequestContext } from '../transport/types'

export const ONLY_OWNERS_RAISE = 'Only an owner of the workspace lets a run of a task cost more than the limit of the task.'

export const mayRaiseTaskLimits = (ctx: Pick<RequestContext, 'principal'>): boolean => !ctx.principal || ctx.principal.role === 'owner'
