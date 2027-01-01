/**
 * The form of a change, for the tab Entries. It brings a tenth of the code of an open entry, and most people come to read (#2516). So it is asked for once the page stands and the browser has
 * nothing else to do, and then it is there with the press on "Change". Whoever is faster is told that it is on its way, and a form that does not come says that too (`lazyPart`).
 */
import { Suspense, useState, type ComponentType } from 'react'
import { lazyPart } from '@nexgile/ui/lazy-part'
import { lateCode } from '../../shell/late-code'
import { LoadingRows } from '../../shell/LoadingState'
import { useMapText } from '../../studio/ontology/map-text'
import type { EntryFormProps } from './EntryForm'

export const formCode = lateCode(() => import('./EntryForm'))
const Later = lazyPart(async () => ({ default: (await formCode.ask()).EntryForm }))

export function ChangeForm(props: EntryFormProps) {
  const t = useMapText()
  // the same one for as long as it is open: another would begin again, without what was written
  const [Form] = useState<ComponentType<EntryFormProps>>(() => formCode.now?.EntryForm ?? Later)
  return <Suspense fallback={<LoadingRows label={t('companyMap.loading')} className="p-4" />}><Form {...props} /></Suspense>
}
