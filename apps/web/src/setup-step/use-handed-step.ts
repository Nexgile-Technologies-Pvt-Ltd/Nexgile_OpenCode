/** Whether a settings page is a step of the setup that was handed to somebody whose own role is not enough for it. */
import { roleAllows, type MySetupHandover } from '@nexgile/platform-client'
import type { CurrentOrg } from '../shell/OrgRoute'
import { handoverOf, useSetupHandovers } from './handovers'
import { STEP_ACTIONS, stepOfPage } from './steps'

export type Handed = { status: 'none' } | { status: 'loading' } | { status: 'handed'; handover: MySetupHandover }

export function useHandedStep(org: CurrentOrg, page: string): Handed {
  const step = stepOfPage(page)
  const asks = step !== null && !org.handedStep && !org.personal && !roleAllows(org.role, STEP_ACTIONS[step])
  const { status, items } = useSetupHandovers(asks)
  if (org.handedStep) return { status: 'handed', handover: org.handedStep }
  if (!asks) return { status: 'none' }
  if (status === 'unknown') return { status: 'loading' }
  const handover = handoverOf(items, org.slug, step)
  return handover ? { status: 'handed', handover } : { status: 'none' }
}
