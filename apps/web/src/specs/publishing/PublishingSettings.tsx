/**
 * **Publishing**, a tab of a project's settings (SRC-17, docs/specs/publishing.md), while the kill switch `specs.publishing` is
 * on: which space of Confluence or folder of SharePoint the approved specs are published to, and whether that is every spec
 * or only those that an Admin published by hand. Everyone who can see the project reads it; `project.manage` changes it. The
 * places themselves are added by the organisation's Owners and Admins, in Connections. Beside the choice is an example of the
 * page there (`PublishedPage.tsx`), and what somebody should look at.
 */
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ExternalLink, MessagesSquare, ShieldCheck } from 'lucide-react'
import { PUBLISHED_SPECS, type ProjectPublishing, type PublishedSpecs, type PublishTargetInProject, type SpecProjectDetail } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { Notice, PrimaryButton } from '../../pages/page-parts'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { STATE_KEYS } from '../../settings/pages/connection-model'
import { nameProps } from '../../shell/display'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { browserTimezone } from '../automations/model'
import { CardChoice } from '../components/CardChoice'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { ProjectSettingsHeading } from '../components/ProjectSettingsParts'
import { rightsIn } from '../hooks/use-own-rights'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { useUnsavedSettings } from '../hooks/useUnsaved'
import { connectionsPath, specPath } from '../paths'
import type { SpecsProblem } from '../specs-errors'
import { ATTENTION_KEYS, PUBLISHED_SPECS_KEYS, publishingProblem } from './model'
import { ChangedThere, isPdf, PublishedPageExample } from './PublishedPage'
import './publishing.css'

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

/** What is set, and how many specs are there. */
export function PublishingNow({ publishing: p, locale }: { publishing: ProjectPublishing; locale: string }) {
  const { t } = useTranslation()
  if (!p.target) return <p className="text-label-sm" data-publishing-now="nowhere">{t('specs.publishing.settings.nowhereNow')}</p>
  return (
    <div className="flex min-w-0 flex-col gap-3 text-label-sm" data-publishing-now={p.target.id}>
      <div className="flex min-w-0 flex-col gap-1">
        <p className="flex min-w-0 flex-wrap items-center gap-x-2">{t('specs.publishing.settings.now')} <PlaceLink target={p.target} /></p>
        <p className="flex min-w-0 flex-wrap gap-x-3 text-foreground/70">
          <span>{t(PUBLISHED_SPECS_KEYS[p.specs].label)}</span>
          <span data-publishing-count={p.published}>{t('specs.publishing.settings.published', { count: p.published, number: formatNumber(p.published, { locale }) })}</span>
        </p>
      </div>
      {p.target.state !== 'ok' && <Notice>{t('specs.publishing.settings.placeFails')}</Notice>}
    </div>
  )
}

/** The specs whose publication waits for somebody, each with what is in the way. */
export function PublishingToLookAt({ publishing: p, hrefOf, locale }: { publishing: ProjectPublishing; hrefOf(slug: string): string; locale: string }) {
  const { t } = useTranslation()
  const id = useId()
  if (p.attention.length === 0) return null
  return (
    <section aria-labelledby={id} className="publishing-look">
      <h3 id={id} data-publishing-attention={p.toLookAt}>
        <MessagesSquare aria-hidden="true" className="size-4 shrink-0" />
        {t('specs.publishing.settings.attention', { count: p.toLookAt, number: formatNumber(p.toLookAt, { locale }) })}
      </h3>
      <ul>
        {p.attention.map(spec => (
          <li key={spec.slug} data-publishing-spec={spec.state}>
            <ShellLink href={hrefOf(spec.slug)}><span {...nameProps(spec.title, 200)} /></ShellLink>
            <span>{t(ATTENTION_KEYS[spec.state])}</span>
          </li>
        ))}
      </ul>
      {p.toLookAt > p.attention.length && <p>{t('specs.publishing.settings.attentionMore', { number: formatNumber(p.attention.length, { locale }) })}</p>}
    </section>
  )
}

export function PublishingSettings({ org, project, client, onNotAllowed }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient; onNotAllowed(): void }) {
  const { t, i18n } = useTranslation()
  const { orgId } = org
  const [publishing, setPublishing] = useState<ProjectPublishing | null>(null)
  const [loadProblem, setLoadProblem] = useState<SpecsProblem | null>(null)
  /** What the person chose and has not saved. What they did not touch is what is stored, also after somebody else changed it. */
  const [draft, setDraft] = useState<Partial<Chosen>>({})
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
  // the answer says what the reader may do here
  const rights = rightsIn(project)
  useEffect(() => {
    void latest.current()
    return () => {
      turn.current += 1
    }
  }, [client, orgId, project.id, rights])
  usePeriodicRefresh(() => {
    if (!saving) void refresh()
  }, REFRESH_MS)

  const stored = publishing && chosenOf(publishing)
  const chosen = stored && { ...stored, ...draft }
  const changed = stored !== null && chosen !== null && (chosen.target !== stored.target || (chosen.target !== NOWHERE && chosen.specs !== stored.specs))
  useUnsavedSettings(changed && !saving)
  const change = (next: Partial<Chosen>) => {
    setSaid('')
    setProblem(null)
    setDraft((now) => ({ ...now, ...next }))
  }

  async function save() {
    if (!chosen || !changed || saving) return
    setSaving(true)
    setSaid('')
    setProblem(null)
    turn.current += 1
    try {
      const body = {
        ...(chosen.target !== stored.target ? { targetId: chosen.target === NOWHERE ? null : chosen.target } : {}),
        ...(chosen.specs !== stored.specs ? { specs: chosen.specs } : {}),
        timeZone: browserTimezone(),
      }
      setPublishing(await client.call('specs.publishing.set', { params: { orgId, projectId: project.id }, body }))
      setDraft({})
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
  const id = useId()
  const canManage = publishing?.allowed.includes('manage') ?? false
  const isChoosing = canManage && publishing !== null && publishing.targets.length > 0
  const shown = publishing && (publishing.targets.find(target => target.id === chosen?.target) ?? (isChoosing ? null : publishing.target))
  // where nothing is chosen yet, the example is a page of Confluence
  const kind = shown?.kind ?? publishing?.targets[0]?.kind ?? 'confluence_cloud'
  return (
    <div className="flex min-w-0 flex-col gap-5" data-publishing-settings={publishing ? (publishing.enabled ? 'on' : 'off') : ''}>
      <ProjectSettingsHeading title={t('specs.publishing.settings.title')} description={t('specs.publishing.settings.intro')} />
      {publishing && !publishing.enabled && <Notice tone="info">{t('specs.publishing.off')}</Notice>}
      {!publishing && !loadProblem && <SkeletonRows rows={2} label={t('specs.publishing.settings.loading')} />}
      {loadProblem && <SpecsProblemNotice problem={loadProblem} onRetry={() => void refresh()} />}
      {publishing && chosen && (
        <div className="publishing">
          <div>
            <PublishingToLookAt publishing={publishing} hrefOf={slug => specPath(org.slug, project.key, slug)} locale={locale} />
            <form
              className="publishing-choice"
              onSubmit={(event) => {
                event.preventDefault()
                void save()
              }}
            >
              <PublishingNow publishing={publishing} locale={locale} />
              {canManage && publishing.targets.length === 0 && (
                <p className="text-label-sm text-foreground/70" data-publishing-none="">
                  {t('specs.publishing.settings.noPlaces')}{' '}
                  <ShellLink href={connectionsPath(org.slug)} className="text-foreground underline underline-offset-2">{t('specs.publishing.settings.openConnections')}</ShellLink>
                </p>
              )}
              {isChoosing && (
                <>
                  <h3 id={`${id}-where`}>{t('specs.publishing.settings.where')}</h3>
                  <CardChoice
                    label={{ by: `${id}-where` }}
                    name="target"
                    value={chosen.target}
                    busy={saving}
                    onPick={target => change({ target })}
                    options={[
                      ...publishing.targets.map(target => ({
                        value: target.id,
                        name: <span {...nameProps(target.name)} />,
                        hint: target.state === 'ok' ? t(isPdf(target.kind) ? 'specs.publishing.settings.pdfsIn' : 'specs.publishing.settings.pagesIn', { place: target.place.name }) : t(STATE_KEYS[target.state]),
                      })),
                      { value: NOWHERE, name: t('specs.publishing.settings.nowhere'), hint: t('specs.publishing.settings.nowhereHint') },
                    ]}
                  />
                  {chosen.target !== NOWHERE && (
                    <>
                      <h3 id={`${id}-which`}>{t('specs.publishing.settings.which')}</h3>
                      <CardChoice<PublishedSpecs>
                        label={{ by: `${id}-which` }}
                        name="specs"
                        value={chosen.specs}
                        busy={saving}
                        onPick={specs => change({ specs })}
                        options={PUBLISHED_SPECS.map(value => ({ value, name: t(PUBLISHED_SPECS_KEYS[value].label), hint: t(PUBLISHED_SPECS_KEYS[value].hint) }))}
                      />
                    </>
                  )}
                  {stored?.target !== NOWHERE && chosen.target !== stored?.target && <Notice tone="info">{t('specs.publishing.settings.pagesStay')}</Notice>}
                  <SpecsProblemNotice problem={problem} />
                  <PrimaryButton type="submit" className="min-h-9 w-fit aria-disabled:cursor-not-allowed aria-disabled:opacity-50" aria-disabled={!changed || saving || undefined} data-publishing-save="">{t(saving ? 'specs.publishing.settings.saving' : 'specs.publishing.settings.save')}</PrimaryButton>
                </>
              )}
              <p className="publishing-note">{t('specs.publishing.settings.soon')}</p>
              <p className="publishing-note publishing-draft">
                <ShieldCheck aria-hidden="true" className="size-4 shrink-0 text-accent" />
                {t('specs.publishing.settings.drafts')}
              </p>
            </form>
            <PublishedPageExample kind={kind} locale={locale} />
            <ChangedThere kind={kind} />
          </div>
        </div>
      )}
      <p role="status" data-press-result="" className="text-label-sm" data-publishing-said="">{said}</p>
    </div>
  )
}
