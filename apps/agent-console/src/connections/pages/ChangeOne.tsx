/** The form of a connection that a page has saved. Which form it is, the kind says, and of a database or a document system its system. */
import { useMemo } from 'react'
import { formOf, type Kind, systemIn } from '../../http-services/form.ts'
import type { SavedPageProps } from '../../http-services/pages/SavedPage.tsx'
import { CertificateLine } from '../../http-services/pages/Secret.tsx'
import type { Held } from '../../http-services/pages/use-edit.tsx'
import type { AreaOfMe } from '../../pages/index.ts'
import { useAnswer } from '../../state/console.tsx'
import { KnownPart } from '../../ui/Page.tsx'
import type { Listed } from '../kinds.ts'
import { FormOf } from './FormOf.tsx'
import { SecretTimes } from './SecretTimes.tsx'

export interface ChangeOneProps {
  data: Held
  now: Parameters<SavedPageProps['children']>[1]
  /** What the list says of it. */
  listed: Listed | undefined
  /** When the page heard last what holds. */
  at: number | null
  refresh(): Promise<void>
}

export function ChangeOne({ data, now, listed, at, refresh }: ChangeOneProps) {
  const forms = useAnswer('connections.forms', { params: { area: now.area.id } })
  const { kind, settings } = data
  const system = systemIn(kind, settings)
  const form = useMemo(() => forms.data && formOf(forms.data, kind as Kind, system), [forms.data, kind, system])
  const times = data.certificate === null && data.secret === 'kept' && kind !== 'worker' && (
    <SecretTimes area={now.area} name={now.name!} times={data} part={null} timeZone={data.timeZone} mayChange at={at} refresh={refresh} />
  )
  const secret = (
    <>
      <CertificateLine {...data} />
      {times}
      {kind === 'worker' && listed && <OfFunctions area={now.area} name={now.name!} listed={listed} timeZone={data.timeZone} at={at} refresh={refresh} />}
    </>
  )
  return (
    <KnownPart known={forms} isSecond>
      {form && (
        <FormOf {...now} form={form} app={kind === 'app' ? String(settings.app) : null} held={data} heard={refresh}>
          {secret}
        </FormOf>
      )}
    </KnownPart>
  )
}

interface OfFunctionsProps extends Pick<ChangeOneProps, 'at' | 'refresh'> {
  area: AreaOfMe
  name: string
  listed: Listed
  timeZone: string
}
/** Each function of a program has secrets of its own, and each of them ends by itself. */
function OfFunctions({ area, name, listed: { functionSecrets }, timeZone, at, refresh }: OfFunctionsProps) {
  const kept = functionSecrets.filter((one) => one.source === 'stored' && one.kept !== null)
  return (
    <ul className="space-y-2">
      {kept.map((one) => (
        <li key={one.name}>
          <p className="text-label font-medium wrap-anywhere">{one.name}</p>
          <SecretTimes area={area} name={name} times={one.kept!} part={one.name} timeZone={timeZone} mayChange at={at} refresh={refresh} />
        </li>
      ))}
    </ul>
  )
}
