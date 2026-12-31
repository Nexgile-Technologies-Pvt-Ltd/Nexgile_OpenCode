import type { FlagService } from '../../flags/flags.ts'

/** Whether a judge can be a program here (EVA-5): it is a part of the quality, and it runs in the sealed box. */
export const judgesPrograms = (flags: Pick<FlagService, 'isEnabled'>, who: { orgId: string; userId?: string }): boolean =>
  flags.isEnabled('studio.gaps.qua', who) && flags.isEnabled('studio.gaps.sbx', who)
