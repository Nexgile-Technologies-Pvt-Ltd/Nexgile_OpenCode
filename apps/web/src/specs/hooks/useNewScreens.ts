/**
 * Whether the person gets the new screens of Specs (UIK-1, plan #1848): one menu with eight places, one page bar of a
 * single line, and the pages built with them. Every page that has an old and a new screen asks here and nowhere else.
 *
 * Off means the screens of before, and so does everything that is not a clear "on": no organisation, an answer that has not
 * arrived, one that failed. The switch comes with `me.get`, so a page that opens never draws the old screen first and the
 * new one after it.
 */
import { useOptionalCurrentOrg } from '../../shell/OrgRoute'
import { useSetFlag } from '../../shell/flags'

export const NEW_SCREENS_FLAG = 'specs.new_screens'

export function useNewScreens(): boolean {
  const org = useOptionalCurrentOrg()
  const on = useSetFlag(NEW_SCREENS_FLAG, org?.orgId ?? null)
  return org !== null && on
}
