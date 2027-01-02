/** The wiki of one repository: its pages on the left, the open one in the middle, and beside it how the wiki keeps itself up to date. */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, BadgeCheck, BookOpen } from 'lucide-react'
import type { WikiSection } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { formatDateTime, formatRelative } from '../../format'
import { PAGE_TITLE, PROJECT_BACK } from '../../pages/page-headings'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { LoadingRows } from '../../shell/LoadingState'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { isBusyElsewhere } from '../../shell/page-heading'
import { wayFromHere, onLinkWithin } from '../../shell/router'
import { ShellLink } from '../../shell/ShellLink'
import { useShellTitle } from '../../shell/titles'
import { EachMinute } from '../../shell/use-now'
import { useTypedSearch } from '../../shell/use-typed-search'
import { useMedia } from '../../specs/hooks/use-media'
import { CARD, LINK } from '../looks'
import { useHash } from '../use-hash'
import { useStep } from '../use-step'
import { anchorOf, wikiPath } from './address'
import { LookAtBoth } from './LookAtBoth'
import { NotRead, Refused } from './parts'
import { FOR_GOOD, wikiRefusal } from './problems'
import { piecesOf, shortCommit } from './shape'
import { useWiki, useWikiHits, useWikiPage, type WikiClient } from './use-wiki'
import { WikiEdit } from './WikiEdit'
import { WikiSettingsDialog } from './WikiSettingsDialogs'
import { isDue, isWriting, problemOf, ProblemWords, Progress, WikiSide, type SideStep } from './WikiSide'
import { partId, WikiPart } from './WikiText'
import { WikiTree } from './WikiTree'
import { shortName } from '../repositories'
import { dayBefore, holds, personName } from './words'

const REFRESH_MS = 60_000
const WRITING_MS = 4_000
const WITH_TREE = '(min-width: 48rem)'

type Dialog = { kind: 'settings' | 'repository' | 'again' | 'delete' } | { kind: 'both'; section: string }

function Look({ section, busy, mayEdit, onBoth, onRight }: { section: WikiSection; busy: boolean; mayEdit: boolean; onBoth(): void; onRight(): void }) {
  const { t } = useTranslation()
  if (!section.toLookAt) return null
  return (
    <section aria-label={t('web.wiki.look.label', { heading: written(section.heading) })} className="flex min-w-0 flex-wrap items-center justify-between gap-x-6 gap-y-2.5 rounded-xl border border-info/30 bg-info-tint px-4 py-3.5 text-label sm:px-5" data-look={section.anchor}>
      <p className="min-w-0 flex-1 basis-64 wrap-anywhere"><strong className="font-semibold">{t('web.wiki.look.who', { name: personName(t, section.byHand?.by.name ?? null) })}</strong> {t('web.wiki.look.changed', { when: dayBefore(section.toLookAt.at) })}</p>
      <span className="flex flex-wrap gap-2">
        <SecondaryButton onClick={onBoth} disabled={busy} aria-haspopup="dialog" data-look-at-both="">{t('web.wiki.look.both')}</SecondaryButton>
        {mayEdit && <SecondaryButton onClick={onRight} disabled={busy} data-still-right="">{t('web.wiki.look.right')}</SecondaryButton>}
      </span>
    </section>
  )
}

export interface OneWikiProps {
  client: WikiClient
  repositoryId: string
  /** Null: the first page. */
  page: string | null
  isWrongAddress: boolean
  onOff(error: unknown): void
}

export function OneWiki({ client, repositoryId, page: named, isWrongAddress, onOff }: OneWikiProps) {
  const { t } = useTranslation()
  const { orgId, slug } = useCurrentOrg()
  const read = useWiki(client, orgId, repositoryId)
  const wiki = read.value
  const open = isWrongAddress ? null : named ?? wiki?.pages[0]?.slug ?? null
  const detail = useWikiPage(client, orgId, repositoryId, open)
  const page = detail.value && !detail.isOther ? detail.value : null
  const [asked, setAsked] = useState('')
  const [words, setWords] = useTypedSearch(asked, setAsked, 250)
  const hits = useWikiHits(client, orgId, repositoryId, asked)
  const [editing, setEditing] = useState<string | null>(null)
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [said, setSaid] = useState('')
  const step = useStep()
  const hasTree = useMedia(WITH_TREE)
  const heading = useRef<HTMLHeadingElement>(null)
  const hash = useHash()
  const isEditing = editing !== null && editing === page?.slug

  const [wikiAgain, pageAgain] = [read.again, detail.again]
  const refresh = useCallback(() => { wikiAgain(); pageAgain() }, [wikiAgain, pageAgain])
  usePeriodicRefresh(refresh, wiki && (isWriting(wiki) || isDue(wiki)) ? WRITING_MS : REFRESH_MS)
  const [wikiError, pageError, hitsError] = [read.error, detail.error, hits.error]
  useEffect(() => { for (const error of [wikiError, pageError, hitsError]) if (error !== null) onOff(error) }, [wikiError, pageError, hitsError, onOff])
  useShellTitle(page ? 'web.wiki.title.page' : wiki ? 'web.wiki.title.of' : null, { page: page ? written(page.title) : '', repository: wiki ? shortName(wiki.repository.fullName) : '' })

  // the page that somebody opened gets the focus once it is there, and the part that the address names is brought into sight
  const shown = useRef<string | null>(null)
  // its text can be there before the wiki around it, and is drawn only with it
  const drawn = wiki ? page : null
  const goTo = useCallback((isAgain: boolean) => {
    if (!drawn) return
    const anchor = anchorOf(window.location.hash)
    const place = `${drawn.slug}#${anchor}`
    if (!isAgain && shown.current === place) return
    const isFirst = shown.current === null
    shown.current = place
    const target = anchor === '' ? null : document.getElementById(partId(anchor))
    if (isFirst && !target && isBusyElsewhere(heading.current)) return
    const focused = target ?? heading.current
    focused?.focus({ preventScroll: true })
    if (target) target.scrollIntoView({ block: 'start' })
    else if (!isFirst) heading.current?.scrollIntoView({ block: 'center' })
  }, [drawn])
  useLayoutEffect(() => goTo(false), [goTo, hash])
  useEffect(() => onLinkWithin(() => goTo(true)), [goTo])

  /** The button that was pressed went with its form or its question: the focus goes to the page, not to nowhere. */
  const keepFocus = () => requestAnimationFrame(() => requestAnimationFrame(() => {
    if (isFocusLost()) heading.current?.focus({ preventScroll: true })
  }))

  const hrefOf = (to: string, anchor: string | null = null) => wikiPath(slug, repositoryId, to, anchor)
  /** What the platform refused because it is old is read again, so that the next press is about what is there. */
  const freshOnOld = async <T,>(work: Promise<T>): Promise<T> => {
    try {
      return await work
    } catch (error) {
      if (wikiRefusal(error).isOld) refresh()
      throw error
    }
  }
  const params = { orgId, repositoryId }
  const write = async (isAll: boolean) => {
    read.put((await freshOnOld(client.call('wiki.write', { params, body: { isAll } }))).wiki)
    setSaid(t('web.wiki.run.started'))
  }
  const stop = async () => read.put((await freshOnOld(client.call('wiki.stop', { params }))).wiki)
  const decide = async (section: string, decision: 'right' | 'take') => {
    if (!page) return
    detail.put((await freshOnOld(client.call('wiki.page.decide', { params: { ...params, page: page.slug }, body: { expectedVersion: page.version, section, decision } }))).page)
    wikiAgain()
    setSaid(t(decision === 'right' ? 'web.wiki.look.doneRight' : 'web.wiki.look.doneTake'))
    keepFocus()
  }
  const onStep = (what: SideStep) => {
    step.clear()
    if (what === 'write') step.run(() => write(false))
    else if (what === 'stop') step.run(stop)
    else setDialog({ kind: what })
  }

  const back = <ShellLink href={wikiPath(slug)} className={`${PROJECT_BACK} self-start`} data-all-wikis=""><ArrowLeft aria-hidden="true" className="size-4 text-accent rtl:rotate-180" />{t('web.wiki.tree.all')}</ShellLink>
  if (!wiki) {
    if (read.error === null) return <LoadingRows label={t('web.wiki.reading')} />
    return (
      <>
        {back}
        {wikiRefusal(read.error).isOld
          ? <div className={`${CARD} flex flex-col items-start gap-2 p-5`} data-wiki-gone=""><h1 tabIndex={-1} className="text-label-lg font-semibold outline-none">{t('web.wiki.gone.title')}</h1><p className="text-label text-secondary">{t('web.wiki.gone.about')}</p></div>
          : <NotRead error={read.error} reading={read.reading} onRetry={read.again} />}
      </>
    )
  }

  const { may } = wiki
  const language = wiki.settings ? holds(wiki.settings, wiki.file).language : undefined
  const problem = problemOf(wiki)
  const dialogs = (
    <>
      {dialog?.kind === 'settings' && (
        <WikiSettingsDialog
          client={client} orgId={orgId} wiki={wiki} onClose={() => setDialog(null)} onOld={wikiAgain} onDelete={wiki.pages.length > 0 ? () => setDialog({ kind: 'delete' }) : null}
          onSaved={(next) => { read.put(next); setDialog(null); setSaid(t('web.wiki.settings.saved')) }}
        />
      )}
      {dialog?.kind === 'again' && (
        <ConfirmDialog
          name="wiki-again" title={t('web.wiki.write.again')} description={<p>{t('web.wiki.write.againAbout')}</p>} confirmLabel={t('web.wiki.write.again')} busyLabel={t('web.wiki.run.starting')} describe={wikiRefusal}
          onClose={() => setDialog(null)} onConfirm={async () => { await write(true); setDialog(null) }}
        />
      )}
      {dialog?.kind === 'repository' && (
        <ConfirmDialog
          name="wiki-into-repository" title={t('web.wiki.pullRequest.button')} description={<p>{t('web.wiki.pullRequest.about')}</p>} confirmLabel={t('web.wiki.pullRequest.make')} busyLabel={t('web.wiki.pullRequest.making')} describe={wikiRefusal}
          onClose={() => setDialog(null)}
          onConfirm={async () => {
            const { pullRequest } = await freshOnOld(client.call('wiki.pullRequest', { params }))
            read.put({ ...wiki, pullRequest })
            wikiAgain()
            setDialog(null)
            setSaid(t('web.wiki.pullRequest.done', { number: String(pullRequest.number) }))
          }}
        />
      )}
      {dialog?.kind === 'delete' && (
        <ConfirmDialog
          danger name="wiki-delete" title={t('web.wiki.delete.title', { repository: shortName(wiki.repository.fullName) })} description={<p>{t('web.wiki.delete.about')}</p>} confirmLabel={t('web.wiki.delete.button')} busyLabel={t('web.wiki.delete.busy')} describe={wikiRefusal}
          onClose={() => setDialog(null)}
          onConfirm={async () => {
            const leadOn = wayFromHere()
            read.put((await client.call('wiki.delete', { params })).wiki)
            setDialog(null)
            leadOn(wikiPath(slug, repositoryId), { replace: true })
            setSaid(t('web.wiki.delete.done'))
          }}
        />
      )}
    </>
  )
  const status = <p role="status" className="sr-only" data-said="">{said}</p>
  const refused = dialog === null && !isEditing && <Refused error={step.error} />

  // ── before the first page ──
  if (wiki.pages.length === 0) {
    const mayWrite = may.manage && !(problem && FOR_GOOD.has(problem))
    return (
      <>
        {back}
        {status}
        <section className={`${CARD} mx-auto flex w-full max-w-3xl flex-col items-start gap-4 p-5 sm:p-8`} data-no-pages="">
          <span className="grid size-11 place-items-center rounded-xl border border-accent/15 bg-accent-tint text-accent"><BookOpen aria-hidden="true" className="size-5" /></span>
          <div className="flex min-w-0 flex-col gap-1.5">
            <h1 ref={heading} tabIndex={-1} className="text-title font-semibold wrap-anywhere outline-none">{t(isWriting(wiki) ? 'web.wiki.first.writing' : 'web.wiki.first.title', { repository: shortName(wiki.repository.fullName) })}</h1>
            <p className="text-label text-secondary">{t(isWriting(wiki) ? 'web.wiki.first.writingAbout' : 'web.wiki.first.about')}</p>
          </div>
          {isWriting(wiki) ? <div className="w-full max-w-sm"><Progress wiki={wiki} busy={step.busy} onStop={() => onStep('stop')} /></div> : (
            <>
              {problem && <ProblemWords wiki={wiki} problem={problem} orgSlug={slug} />}
              {!may.manage && <p className="text-label-sm text-secondary" data-ask-admin="">{t('web.wiki.first.askAdmin')}</p>}
              {may.manage && (
                <div className="flex flex-wrap gap-2">
                  {mayWrite && <PrimaryButton disabled={step.busy} onClick={() => onStep('write')} data-write="">{t(problem ? (problem === 'stopped' ? 'web.wiki.write.goOn' : 'cloud.common.tryAgain') : 'web.wiki.write.first')}</PrimaryButton>}
                  <SecondaryButton disabled={step.busy} onClick={() => onStep('settings')} aria-haspopup="dialog" data-wiki-settings="">{t('web.wiki.settings.button')}</SecondaryButton>
                </div>
              )}
            </>
          )}
          {refused}
        </section>
        {dialogs}
      </>
    )
  }

  const tree = <WikiTree wiki={wiki} open={open} words={words} onWords={setWords} asked={asked} hits={hits} allHref={wikiPath(slug)} hrefOf={hrefOf} />
  const isPageGone = isWrongAddress || (detail.error !== null && wikiRefusal(detail.error).isOld === true)
  const both = dialog?.kind === 'both' ? page?.sections.find((one) => one.id === dialog.section && one.toLookAt) : undefined
  return (
    <div className="grid min-w-0 items-start gap-3 md:grid-cols-[15.5rem_minmax(0,1fr)] xl:grid-cols-[15.5rem_minmax(0,1fr)_21rem]" data-one-wiki={repositoryId} data-ready={page || isPageGone ? '' : undefined}>
      {hasTree ? <div className="sticky top-3 flex max-h-[calc(100dvh-5rem)] min-w-0 flex-col gap-3 xl:row-span-2">{tree}</div> : (
        <details className="min-w-0" key={open} open={asked !== '' || undefined}>
          <summary className={`${LINK} inline-flex min-h-8 cursor-pointer items-center`} data-show-pages="">{t('web.wiki.tree.show', { repository: shortName(wiki.repository.fullName) })}</summary>
          <div className="flex flex-col gap-3 pt-2 [&>nav]:max-h-[60dvh]">{tree}</div>
        </details>
      )}
      <div className="flex min-w-0 flex-col gap-3">
        {status}
        {isPageGone && <div className={`${CARD} flex flex-col items-start gap-2 p-5`} data-page-gone=""><h1 className="text-label-lg font-semibold">{t('web.wiki.page.goneTitle')}</h1><p className="text-label text-secondary">{t('web.wiki.page.goneAbout')}</p><ShellLink href={hrefOf(wiki.pages[0]!.slug)} className={LINK}>{t('web.wiki.page.toFirst')}</ShellLink></div>}
        {!isPageGone && detail.error !== null && <NotRead error={detail.error} reading={detail.reading} onRetry={detail.again} />}
        {!page && detail.error === null && !isPageGone && <div className={`${CARD} p-5`}><LoadingRows label={t('web.wiki.reading')} /></div>}
        {page && isEditing && (
          <WikiEdit
            key={page.slug} page={page} place={`wiki.${repositoryId}.${page.slug}`} onOld={pageAgain} onCancel={() => { setEditing(null); keepFocus() }}
            onSave={async (text, version) => {
              detail.put((await client.call('wiki.page.put', { params: { ...params, page: page.slug }, body: { expectedVersion: version, text } })).page)
              wikiAgain()
              setEditing(null)
              setSaid(t('web.wiki.edit.saved'))
              keepFocus()
            }}
          />
        )}
        {page && !isEditing && (
          <article aria-labelledby="wiki-page-title" className="flex min-w-0 flex-col gap-3" data-wiki-page={page.slug} data-version={page.version}>
            {piecesOf(page.sections).map((sections, n) => {
              const last = sections.at(-1)
              return (
                <div key={sections[0]?.id ?? 'empty'} className="contents">
                  <div className={`${CARD} flex flex-col gap-3 p-4 sm:p-5`}>
                    {n === 0 && (
                      <header className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2">
                        <h1 id="wiki-page-title" ref={heading} tabIndex={-1} lang={language} dir="auto" className={PAGE_TITLE}>{written(page.title)}</h1>
                        <span className="flex flex-wrap items-center gap-2">
                          <span className="inline-flex items-center gap-1 rounded-full bg-success-tint px-2.5 py-0.5 text-label-sm font-medium text-success" title={t('web.wiki.page.rightTitle', { commit: page.commit, when: formatDateTime(page.checkedAt) })} data-right-at={page.commit}><BadgeCheck aria-hidden="true" className="size-3.5 shrink-0" /><EachMinute>{() => t('web.wiki.page.right', { commit: shortCommit(page.commit), when: formatRelative(page.checkedAt) })}</EachMinute></span>
                          {may.edit && <SecondaryButton onClick={() => { step.clear(); setEditing(page.slug) }} disabled={step.busy} data-change="">{t('web.wiki.edit.button')}</SecondaryButton>}
                        </span>
                      </header>
                    )}
                    {page.sections.length === 0 && <p className="text-label text-secondary">{t('web.wiki.page.empty')}</p>}
                    {sections.map((section) => <WikiPart key={section.id} section={section} language={language} hrefOf={(anchor) => hrefOf(page.slug, anchor)} />)}
                  </div>
                  {last?.toLookAt && <Look section={last} busy={step.busy} mayEdit={may.edit} onBoth={() => { step.clear(); setDialog({ kind: 'both', section: last.id }) }} onRight={() => step.run(() => decide(last.id, 'right'))} />}
                </div>
              )
            })}
          </article>
        )}
        {refused}
      </div>
      <aside aria-label={t('web.wiki.side.label')} className="flex min-w-0 flex-col gap-3 md:col-start-2 xl:col-start-3 xl:sticky xl:top-3">
        <WikiSide wiki={wiki} orgSlug={slug} busy={step.busy} onStep={onStep} />
      </aside>
      {dialogs}
      {both && <LookAtBoth section={both} mayEdit={may.edit} onClose={() => setDialog(null)} onDecide={async (decision) => { await decide(both.id, decision); setDialog(null) }} />}
    </div>
  )
}
