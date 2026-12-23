/**
 * **Publishing**, a tab of a project's settings (SRC-17, docs/specs/publishing.md), while the kill switch `specs.publishing` is
 * on: which space of Confluence or folder of SharePoint the approved specs are published to, and whether that is every spec
 * or only those that an Admin published by hand. Everyone who can see the project reads it; `project.manage` changes it. The
 * places themselves are added by the organisation's Owners and Admins, in Connections.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ExternalLink } from 'lucide-react'
import { PUBLISHED_SPECS, type ProjectPublishing, type PublishedSpecs, type PublishTargetInProject, type SpecProjectDetail } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { Notice, PrimaryButton } from '../../pages/page-parts'
import { Choice } from '../../settings/components/form-fields'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { STATE_KEYS } from '../../settings/pages/connection-model'
import { nameProps } from '../../shell/display'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { browserTimezone } from '../automations/model'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { ProjectSettingsHeading } from '../components/ProjectSettingsParts'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { connectionsPath, specPath } from '../paths'
import type { SpecsProblem } from '../specs-errors'
import { ATTENTION_KEYS, publishingProblem } from './model'

/** The specs are published by a job: the counts are read again now and then. */
const REFRESH_MS = 15_000
const NOWHERE = 'nowhere'

interface Chosen {
  /** A place's id, or `nowhere`. */
  target: string
  specs: PublishedSpecs
}
const chosenOf = (p: ProjectPublishing): Chosen => ({ target: p.target?.id ?? NOWHERE, specs: p.specs })

function PlaceLink({ target }: { target: PublishTargetInProject }) {
  return (
    <a href={target.place.url} target="_blank" rel="noopener noreferrer nofollow" referrerPolicy="no-referrer" className="inline-flex min-h-6 max-w-full items-center gap-1 underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-accent" data-publishing-place="">
      <span className="min-w-0 wrap-anywhere">{target.place.name}</span>
      <ExternalLink aria-hidden="true" className="size-3.5 shrink-0" />
    </a>
  )
}

/** What is set, how many specs are there, and which of them somebody should look at. */
export function PublishingNow({ publishing: p, hrefOf, locale }: { publishing: ProjectPublishing; hrefOf(slug: string): string; locale: string }) {
  const { t } = useTranslation()
  if (!p.target) return <p className="text-label-sm" data-publishing-now="nowhere">{t('specs.publishing.settings.nowhereNow')}</p>
  return (
    <div className="flex min-w-0 flex-col gap-3 text-label-sm" data-publishing-now={p.target.id}>
      <div className="flex min-w-0 flex-col gap-1">
        <p className="flex min-w-0 flex-wrap items-center gap-x-2">{t('specs.publishing.settings.now')} <PlaceLink target={p.target} /></p>
        <p>{t(`specs.publishing.settings.specs.${p.specs}`)}</p>
        <p data-publishing-count={p.published}>{t('specs.publishing.settings.published', { count: p.published, number: formatNumber(p.published, { locale }) })}</p>
      </div>
      {p.target.state !== 'ok' && <Notice>{t('specs.publishing.settings.placeFails')}</Notice>}
      {p.attention.length > 0 && (
        <section aria-labelledby="publishing-attention" className="flex min-w-0 flex-col gap-1.5">
          <h3 id="publishing-attention" className="font-medium" data-publishing-attention={p.toLookAt}>{t('specs.publishing.settings.attention', { count: p.toLookAt, number: formatNumber(p.toLookAt, { locale }) })}</h3>
          <ul className="flex min-w-0 flex-col divide-y divide-border rounded-xl border border-border bg-sunken">
            {p.attention.map(spec => (
              <li key={spec.slug} className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1 px-3 py-2" data-publishing-spec={spec.state}>
                <ShellLink href={hrefOf(spec.slug)} className="min-w-0 underline underline-offset-2 wrap-anywhere"><span {...nameProps(spec.title, 200)} /></ShellLink>
                <span className="text-foreground/70">{t(ATTENTION_KEYS[spec.state])}</span>
              </li>
            ))}
          </ul>
          {p.toLookAt > p.attention.length && <p className="text-foreground/70">{t('specs.publishing.settings.attentionMore', { number: formatNumber(p.attention.length, { locale }) })}</p>}
        </section>
      )}
    </div>
  )
}

export function PublishingSettings({ org, project, client, onNotAllowed }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient; onNotAllowed(): void }) {
  const { t, i18n } = useTranslation()
  const { orgId } = org
  const [publishing, setPublishing] = useState<ProjectPublishing | null>(null)
  const [loadProblem, setLoadProblem] = useState<SpecsProblem | null>(null)
  /** What the person chose and has not saved; null: what is stored. */
  const [draft, setDraft] = useState<Chosen | null>(null)
  const [saving, setSaving] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const [said, setSaid] = useState('')
  /** An answer that was asked for before a change, or by a page that is gone, is not shown. */
  const turn = useRef(0)

  const refresh = useCallback(async () => {
    const mine = ++turn.current
    try {
      const answer = await client.call('specs.publishing.get', { params: { orgId, projectId: project.id } })
      if (mine !== turn.current) return
      setLoadProblem(null)
      setPublishing(answer)
    } catch (error) {
      if (mine !== turn.current) return
      const found = publishingProblem(error)
      setLoadProblem(found)
      if (found.notAllowed || found.gone) onNotAllowed()
    }
  }, [client, onNotAllowed, orgId, project.id])
  const latest = useRef(refresh)
  latest.current = refresh
  useEffect(() => {
    void latest.current()
    return () => {
      turn.current += 1
    }
  }, [client, orgId, project.id])
  usePeriodicRefresh(() => {
    if (!saving) void refresh()
  }, REFRESH_MS)

  const stored = publishing && chosenOf(publishing)
  const chosen = draft ?? stored
  const changed = stored !== null && chosen !== null && (chosen.target !== stored.target || (chosen.target !== NOWHERE && chosen.specs !== stored.specs))
  const change = (next: Partial<Chosen>) => {
    setSaid('')
    setProblem(null)
    setDraft({ ...chosen!, ...next })
  }

  async function save() {
    if (!chosen || !changed || saving) return
    setSaving(true)
    setSaid('')
    setProblem(null)
    turn.current += 1
    try {
      setPublishing(await client.call('specs.publishing.set', { params: { orgId, projectId: project.id }, body: { targetId: chosen.target === NOWHERE ? null : chosen.target, specs: chosen.specs, timeZone: browserTimezone() } }))
      setDraft(null)
      setSaid(t('specs.project.settings.saved'))
    } catch (error) {
      const found = publishingProblem(error)
      setProblem(found)
      if (found.notAllowed) onNotAllowed()
      // the place was removed meanwhile: the list shows which ones are left
      void refresh()
    } finally {
      setSaving(false)
    }
  }

  const locale = i18n.language || 'en'
  const canManage = publishing?.allowed.includes('manage') ?? false
  return (
    <div className="flex min-w-0 flex-col gap-5" data-publishing-settings={publishing ? (publishing.enabled ? 'on' : 'off') : ''}>
      <ProjectSettingsHeading title={t('specs.publishing.settings.title')} description={t('specs.publishing.settings.intro')} />
      {publishing && !publishing.enabled && <Notice tone="info">{t('specs.publishing.off')}</Notice>}
      {!publishing && !loadProblem && <SkeletonRows rows={2} label={t('specs.publishing.settings.loading')} />}
      {loadProblem && <SpecsProblemNotice problem={loadProblem} onRetry={() => void refresh()} />}
      {publishing && <PublishingNow publishing={publishing} hrefOf={slug => specPath(org.slug, project.key, slug)} locale={locale} />}
      {publishing && canManage && publishing.targets.length === 0 && (
        <p className="text-label-sm text-foreground/70" data-publishing-none="">
          {t('specs.publishing.settings.noPlaces')}{' '}
          <ShellLink href={connectionsPath(org.slug)} className="text-foreground underline underline-offset-2">{t('specs.publishing.settings.openConnections')}</ShellLink>
        </p>
      )}
      {publishing && chosen && canManage && publishing.targets.length > 0 && (
        <form
          className="flex min-w-0 flex-col gap-5 rounded-xl border border-border bg-sunken p-4 sm:p-5"
          onSubmit={(event) => {
            event.preventDefault()
            void save()
          }}
        >
          <Choice
            legend={t('specs.publishing.settings.where')}
            name="target"
            value={chosen.target}
            busy={saving}
            onPick={target => change({ target })}
            options={[
              { value: NOWHERE, label: t('specs.publishing.settings.nowhere') },
              ...publishing.targets.map(target => ({
                value: target.id,
                label: t('specs.publishing.settings.placeOf', { name: target.name, place: target.place.name }),
                ...(target.state === 'ok' ? {} : { hint: t(STATE_KEYS[target.state]) }),
              })),
            ]}
          />
          {chosen.target !== NOWHERE && (
            <Choice<PublishedSpecs>
              legend={t('specs.publishing.settings.which')}
              name="specs"
              value={chosen.specs}
              busy={saving}
              onPick={specs => change({ specs })}
              options={PUBLISHED_SPECS.map(value => ({ value, label: t(`specs.publishing.settings.specs.${value}`), hint: t(`specs.publishing.settings.specs.${value}Hint`) }))}
            />
          )}
          {stored?.target !== NOWHERE && chosen.target !== stored?.target && <Notice tone="info">{t('specs.publishing.settings.pagesStay')}</Notice>}
          <SpecsProblemNotice problem={problem} />
          <div className="flex flex-wrap items-center gap-3">
            <PrimaryButton type="submit" className="min-h-9 aria-disabled:cursor-not-allowed aria-disabled:opacity-50" aria-disabled={!changed || saving || undefined} data-publishing-save="">{t(saving ? 'specs.publishing.settings.saving' : 'specs.publishing.settings.save')}</PrimaryButton>
          </div>
        </form>
      )}
      <p role="status" aria-live="polite" className="text-label-sm" data-publishing-said="">{said}</p>
    </div>
  )
}
