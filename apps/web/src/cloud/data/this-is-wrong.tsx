/** "This is wrong" below an answer (DRF-5), in each place where one stands: its code and the texts of the company map load with the first answer, and only where the map is switched on. */
import { lazy, Suspense, type ComponentProps } from 'react'
import { i18n } from '@nexgile/shared/i18n'
import { withMapStrings } from '../../app-strings'
import { useSetFlag } from '../../shell/flags'
import { ButtonWaits } from '../../shell/LoadingState'

/** Loads it ahead, where the map is switched on for sure. */
export const wrongCode = withMapStrings(i18n, () => import('../../company-map/wrong/ThisIsWrong'))
const Button = lazy(wrongCode)

export function ThisIsWrong(props: ComponentProps<typeof Button>) {
  return useSetFlag('cloud.company_map', props.place.orgId) ? <Suspense fallback={<ButtonWaits />}><Button {...props} /></Suspense> : null
}
