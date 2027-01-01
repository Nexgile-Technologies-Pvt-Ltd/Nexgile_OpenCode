/**
 * CLI-7: what the web host adds to a workspace for the person's own computers (docs/desktop/share-a-folder.md), behind `cloud.local_folder`: their rows in the
 * list of a chat's sources. Its code loads when the list opens for the first time.
 */
import { lazy, Suspense, type ComponentProps } from 'react'
import { i18n } from '@nexgile/shared/i18n'
import type { HostOwnComputers } from '@/host/types'
import { withCoworkStrings } from '../../app-strings'
import { useSetFlag } from '../../shell/flags'
import type { ComputersPlace } from './SourceRows'

const SourceRows = lazy(withCoworkStrings(i18n, () => import('./SourceRows')))

export function hostComputers(place: ComputersPlace): HostOwnComputers {
  return {
    Rows: function OwnComputers(props: ComponentProps<HostOwnComputers['Rows']>) {
      const isOn = useSetFlag('cloud.local_folder', place.orgId)
      // The list shows its sources meanwhile, so nothing is said about the wait
      return isOn ? <Suspense fallback={null}><SourceRows place={place} {...props} /></Suspense> : null
    },
  }
}
