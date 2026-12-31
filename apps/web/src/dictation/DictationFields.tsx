/**
 * The microphone at every long field of an organisation's pages (EVR-3), behind `cloud.dictation_languages`. Its code loads for whoever has the switch on.
 */
import { lazy, Suspense, type ComponentType } from 'react'
import { useSetFlag } from '../shell/flags'

interface Props { orgId: string; inWorkspace: boolean }
const Nothing: ComponentType<Props> = () => null
const Fields = lazy<ComponentType<Props>>(() => import('./ShellDictation').then((module) => ({ default: module.ShellDictation }), () => ({ default: Nothing })))

export function DictationFields({ orgId, inWorkspace }: Props) {
  const isOn = useSetFlag('cloud.dictation_languages', orgId)
  return isOn ? <Suspense fallback={null}><Fields key={orgId} orgId={orgId} inWorkspace={inWorkspace} /></Suspense> : null
}
