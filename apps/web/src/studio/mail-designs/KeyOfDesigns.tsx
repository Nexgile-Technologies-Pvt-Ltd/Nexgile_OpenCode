/**
 * `/o/:orgSlug/settings/mail-designs?page=key`: the key that signs the versions of the designs, beside the designs themselves. It is the key of the releases and of
 * the content rules too, but the pages of those belong to a project or to another part of Studio, which can be off where the designs are on.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SettingsColumn, SettingsPageHeading } from '../../settings/components/SettingsPageHeading'
import { LoadingRows } from '../../shell/LoadingState'
import { ShellLink } from '../../shell/ShellLink'
import { LINK, Problem, SaidHere } from '../changes/parts'
import type { StudioClient } from '../home-store'
import { mailDesignsPath } from '../paths'
import { Keys } from '../release/KeyPage'
import { useKept } from '../tests/use-kept'
import { useWhileOn } from '../while-on'

export function KeyOfDesigns({ client, orgId, slug }: { client: StudioClient; orgId: string; slug: string }) {
  const { t } = useTranslation()
  const heading = useRef<HTMLHeadingElement>(null)
  const [said, setSaid] = useState('')
  const read = useCallback((signal: AbortSignal) => client.call('studio.signing.get', { params: { orgId } }, { signal }), [client, orgId])
  const { value, error, again } = useKept(read)
  const isThere = value !== null
  useEffect(() => {
    if (isThere) heading.current?.focus()
  }, [isThere])
  const isOff = useWhileOn(error, orgId)
  if (isOff) return isOff
  return (
    <SettingsColumn>
      <SettingsPageHeading title={t('web.settings.mailDesigns.title')}><ShellLink href={mailDesignsPath(slug)} className={LINK} data-to-designs="">{t('studio.mailDesigns.key.back')}</ShellLink></SettingsPageHeading>
      <SaidHere isResult>{said && <p dir="auto" className="rounded-md border border-border bg-foreground/[0.03] px-3 py-2 text-label-sm wrap-anywhere" data-designs-said="">{said}</p>}</SaidHere>
      {error !== null && <Problem error={error} onRetry={again} />}
      {value ? <Keys client={client} params={{ orgId }} heading={heading} signing={value} about={t('studio.mailDesigns.key.about')} isKeyOnly onSay={setSaid} onChanged={again} /> : error === null && <LoadingRows label={t('studio.releases.key.reading')} />}
    </SettingsColumn>
  )
}
