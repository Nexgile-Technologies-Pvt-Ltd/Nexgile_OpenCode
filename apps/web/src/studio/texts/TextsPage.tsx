/**
 * The shared texts, `/o/:orgSlug/studio/texts` (#1771, docs/agents/shared-texts.md): what holds for all projects, such as how one writes to
 * customers, written once. Each row says how many projects have it, and how many of them have an older version.
 */
import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, Plus, ScrollText } from 'lucide-react'
import { written } from '@nexgile/agent-spec/signs'
import { memberAllows, type StudioTextInfo } from '@nexgile/platform-client'
import { formatDate, formatNumber } from '../../format'
import { HEADER_ACTION, PAGE_DESCRIPTION, PAGE_TITLE, PROJECT_BACK } from '../../pages/page-headings'
import { PrimaryButton } from '../../pages/page-parts'
import { LoadingRows } from '../../shell/LoadingState'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { platform } from '../../shell/platform'
import { navigateShell } from '../../shell/router'
import { ShellLink } from '../../shell/ShellLink'
import { useShellTitle } from '../../shell/titles'
import { Problem } from '../changes/parts'
import { useReadBack } from '../changes/use-read'
import type { StudioClient } from '../home-store'
import { STUDIO_PAGE } from '../layout'
import { studioNewTextPath, studioPath, studioTextPath } from '../paths'
import { UnitMark } from '../units/parts'
import { useWhileOn } from '../while-on'

function Row({ text, orgSlug }: { text: StudioTextInfo; orgSlug: string }) {
  const { t } = useTranslation()
  const { id, title, description, version, writtenAt, writtenBy, projects, older, unit } = text
  return (
    <li className="group relative flex min-w-0 flex-col gap-1 px-3 py-4 first:rounded-t-xl last:rounded-b-xl focus-within:bg-accent-tint hover:bg-sunken sm:px-5" data-text-row={id}>
      {/* The whole row is the link, and its name is the title alone */}
      <h2 className="text-label-lg font-semibold wrap-anywhere"><ShellLink href={studioTextPath(orgSlug, id)} dir="auto" className="after:absolute after:inset-0 group-hover:text-accent">{written(title)}</ShellLink></h2>
      <p dir="auto" className="line-clamp-2 max-w-4xl text-label-sm wrap-anywhere">{written(description)}</p>
      <p className="text-label-sm text-secondary wrap-anywhere">
        {t('studio.texts.versionBy', { version, date: formatDate(writtenAt), name: writtenBy?.name ?? t('studio.changes.maker.nobody') })}
        {' · '}
        <span data-text-projects={projects}>{t('studio.texts.projects', { count: projects, number: formatNumber(projects) })}</span>
        {older > 0 && <>{' · '}<span className="font-medium text-foreground" data-text-older={older}>{t('studio.texts.older', { count: older, number: formatNumber(older) })}</span></>}
      </p>
      <UnitMark unit={unit} />
    </li>
  )
}

function OpenTexts({ client }: { client: StudioClient }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const heading = usePageHeadingFocus()
  useShellTitle('studio.texts.title')
  const read = useCallback((signal: AbortSignal) => client.call('studio.texts.list', { params: { orgId: org.orgId } }, { signal }), [client, org.orgId])
  const { value, error, reading, again } = useReadBack(read)
  const off = useWhileOn(error, org.orgId)
  if (off) return off
  const mayEdit = memberAllows(org, 'studio.package.edit')
  const isFull = value !== null && value.texts.length >= value.limit
  const newText = mayEdit && !isFull && <PrimaryButton onClick={() => navigateShell(studioNewTextPath(org.slug))} className={HEADER_ACTION} data-text-new=""><Plus aria-hidden="true" className="size-4 shrink-0" />{t('studio.texts.new')}</PrimaryButton>
  return (
    <div className={STUDIO_PAGE} data-studio-texts="" data-ready={value ? '' : undefined}>
      <header className="flex min-w-0 flex-col items-start gap-3">
        <ShellLink href={studioPath(org.slug)} className={PROJECT_BACK}><ArrowLeft aria-hidden="true" className="size-4 text-accent rtl:rotate-180" />{t('studio.project.back')}</ShellLink>
        <div className="flex w-full min-w-0 flex-col gap-3 lg:flex-row lg:items-center lg:gap-6">
          <div className="flex min-w-0 max-w-5xl flex-1 flex-col gap-1">
            <h1 ref={heading} tabIndex={-1} className={PAGE_TITLE}>{t('studio.texts.title')}</h1>
            <p className={PAGE_DESCRIPTION}>{t('studio.texts.intro')}</p>
          </div>
          {value && value.texts.length > 0 && newText}
        </div>
      </header>
      {error !== null && <Problem error={error} reading={reading} onRetry={again} />}
      {!value && error === null && <LoadingRows label={t('studio.texts.loading')} />}
      {isFull && <p className="text-label-sm" data-texts-full="">{t('studio.texts.refused.tooMany', { max: formatNumber(value.limit) })}</p>}
      {value?.texts.length === 0 && (
        <section className="flex flex-col items-center gap-3 rounded-2xl border border-border bg-raised px-4 py-10 text-center shadow-lift-1" data-texts-none="">
          <span className="grid size-12 place-items-center rounded-2xl border border-accent/15 bg-accent-tint text-accent"><ScrollText aria-hidden="true" className="size-6" strokeWidth={1.75} /></span>
          <h2 className="text-label-lg font-semibold">{t('studio.texts.noneTitle')}</h2>
          <p className="max-w-md text-label text-secondary">{t('studio.texts.noneText')}</p>
          {newText}
        </section>
      )}
      {value && value.texts.length > 0 && (
        <ul role="list" aria-label={t('studio.texts.title')} className="flex min-w-0 flex-col divide-y divide-border rounded-xl border border-border bg-raised shadow-lift-1" data-texts={value.texts.length}>
          {value.texts.map((text) => <Row key={text.id} text={text} orgSlug={org.slug} />)}
        </ul>
      )}
    </div>
  )
}

/** Another organisation starts anew: nothing of the one before shows. */
export default function TextsPage({ client = platform }: { client?: StudioClient }) {
  return <OpenTexts key={useCurrentOrg().orgId} client={client} />
}
