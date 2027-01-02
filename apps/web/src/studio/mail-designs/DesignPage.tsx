/**
 * One design for the emails in which a company asks people, `/o/:orgSlug/studio/mail-designs/:designId` (STP-3, docs/agents/mail-designs.md): colours, a logo
 * and lines above and below, or an own HTML, how it looks, a test to oneself, and the versions. The words of a question stay in the package.
 */
import { useDeferredValue, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft } from 'lucide-react'
import { cleanOf, MAIL_DESIGN_LIMITS, type MailDesign, sizeOfDesign } from '@nexgile/agent-spec/mail-designs'
import { STUDIO_MAIL_DESIGN_LIMITS, STUDIO_MAIL_DESIGN_TEST_LANGUAGES, type StudioMailDesign } from '@nexgile/platform-client'
import { activeLanguage, formatNumber } from '../../format'
import { HEADER_ACTION, PAGE_DESCRIPTION, PAGE_TITLE, PROJECT_BACK } from '../../pages/page-headings'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { LoadingRows } from '../../shell/LoadingState'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { platform } from '../../shell/platform'
import { wayFromHere } from '../../shell/router'
import { ShellLink } from '../../shell/ShellLink'
import { useShellTitle } from '../../shell/titles'
import { LINK, Problem, SaidHere } from '../changes/parts'
import { Refused } from '../content-rules/parts'
import { toFirstWrong } from '../first-wrong'
import type { StudioClient } from '../home-store'
import { useOnce } from '../once'
import { STUDIO_PAGE } from '../layout'
import { mailDesignKeyPath, mailDesignsPath } from '../paths'
import { useStep } from '../release/parts'
import { untilGone } from '../studio-errors'
import { useWhileOn } from '../while-on'
import { Look } from './Look'
import { Preview, type Screen } from './Preview'
import { useDesign, wrongIn, type Written } from './use-design'
import { Versions, Waiting } from './Versions'
import { designProblem } from './words'

const SMALL = 'h-8 shrink-0 text-label-sm max-md:h-11'

/** Which version it is and how it stands: "Version 3, a draft." */
function stateWords(t: ReturnType<typeof useTranslation>['t'], page: StudioMailDesign, isChanged: boolean): string {
  const { info, draft, next } = page
  if (info.waiting !== null) return t('studio.mailDesigns.is.waiting', { number: formatNumber(info.waiting) })
  if (draft || isChanged) return t('studio.mailDesigns.is.draft', { number: formatNumber(next) })
  return t('studio.mailDesigns.is.used', { number: formatNumber(info.number ?? next) })
}

export function DesignView({ client, orgId, slug, designId }: { client: StudioClient; orgId: string; slug: string; designId: string }) {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  const of = useDesign(client, orgId, designId)
  const { page, error, reading, again, written, isChanged, isBehind, change, save, take } = of
  useShellTitle('studio.mailDesigns.titleOf', { name: page?.info.title ?? t('studio.mailDesigns.pageTitle') })
  const { busy, error: refused, run } = useStep(again, designProblem)
  const once = useOnce()
  const [said, setSaid] = useState('')
  const [asks, setAsks] = useState<'use' | 'delete' | 'discard' | null>(null)
  const [screen, setScreen] = useState<Screen>('telephone')
  const columns = useRef<HTMLDivElement>(null)

  const wrong = useMemo(() => (written ? wrongIn(written) : new Map<string, string>()), [written])
  // while somebody types, the letters come first, and the email behind them
  const calm = useDeferredValue(written?.design ?? null)
  const lastGood = useRef<MailDesign | null>(null)
  const drawn = useMemo(() => {
    if (calm !== null && ![...wrongIn({ title: '-', design: calm }).keys()].some((path) => !path.startsWith('front'))) lastGood.current = calm
    return lastGood.current
  }, [calm])
  const clean = useMemo(() => (drawn && calm?.html !== undefined ? cleanOf(drawn) : null), [drawn, calm])
  const size = useMemo(() => (drawn ? sizeOfDesign(drawn) : null), [drawn])
  const isOff = useWhileOn(error, orgId)
  if (isOff) return isOff

  const settingsHref = mailDesignsPath(slug)
  const params = { orgId, designId }
  const isBusy = busy !== null
  const hasChange = page !== null && page.info.waiting === null && (page.draft !== null || isChanged)
  const isFrontGone = written?.design.front !== undefined && page !== null && !page.fronts.includes(written.design.front)
  const isReady = wrong.size === 0 && !size?.isTooLarge && (clean?.problems.length ?? 0) === 0 && !isFrontGone
  /** Each step begins with what is on the page, so nobody sends a test of something else than they see. */
  const step = (name: string, act: (now: StudioMailDesign) => Promise<string>) => {
    setSaid('')
    if (wrong.size > 0) return toFirstWrong(columns.current)
    void run(name, async () => setSaid(await act(await save())))
  }
  const doSave = () => step('save', async () => t('studio.mailDesigns.done.saved'))
  const doTest = () => step('test', async ({ revision }) => {
    const language = STUDIO_MAIL_DESIGN_TEST_LANGUAGES.find((one) => activeLanguage().startsWith(one)) ?? 'en'
    const { to } = await once(['test', revision, language], (idempotencyKey) => client.call('studio.mailDesigns.test', { params, body: { revision, language } }, { idempotencyKey }))
    return t('studio.mailDesigns.done.tested', { to })
  })
  const doUse = () => step('use', async ({ revision }) => {
    const next = await client.call('studio.mailDesigns.use', { params, body: { revision } })
    take(next)
    setAsks(null)
    return t(next.info.waiting === null ? 'studio.mailDesigns.done.used' : 'studio.mailDesigns.done.waits', { number: formatNumber(next.info.waiting ?? next.info.number ?? 0) })
  })
  const askUse = () => {
    setSaid('')
    if (!isReady) return toFirstWrong(columns.current)
    setAsks('use')
  }
  const on = (name: string, words: string, act: (now: StudioMailDesign) => Promise<StudioMailDesign>) => {
    setSaid('')
    void run(name, async () => { take(await act(page!)); setAsks(null); setSaid(words) })
  }
  return (
    <div className={STUDIO_PAGE} data-mail-design={page?.info.name ?? ''} data-ready={written ? '' : undefined} data-changed={isChanged || undefined} data-is-stored={isChanged ? undefined : ''} data-revision={page?.revision}>
      <header className="flex min-w-0 flex-col items-start gap-3">
        <ShellLink href={settingsHref} className={PROJECT_BACK}><ArrowLeft aria-hidden="true" className="size-4 text-accent rtl:rotate-180" />{t('studio.mailDesigns.back')}</ShellLink>
        <div className="flex w-full min-w-0 flex-wrap items-center justify-between gap-3 sm:gap-6">
          <div className="flex min-w-0 max-w-5xl flex-1 basis-96 flex-col gap-1">
            <h1 ref={heading} tabIndex={-1} className={PAGE_TITLE}>{t('studio.mailDesigns.pageTitle')}</h1>
            {page && <p dir="auto" className={PAGE_DESCRIPTION} data-design-state="">{t('studio.mailDesigns.about', { title: page.info.title })} {stateWords(t, page, isChanged)}</p>}
          </div>
          {page?.mayWrite && written && (
            <div className="flex min-w-0 flex-wrap items-center gap-3">
              {isChanged && <SecondaryButton onClick={doSave} disabled={isBusy} className={HEADER_ACTION} data-design-save="">{t(busy === 'save' ? 'studio.mailDesigns.saving' : 'studio.mailDesigns.saveDesign')}</SecondaryButton>}
              <SecondaryButton onClick={doTest} disabled={isBusy} className={HEADER_ACTION} data-design-test="">{t(busy === 'test' ? 'studio.mailDesigns.testing' : 'studio.mailDesigns.sendTest')}</SecondaryButton>
              {hasChange && <PrimaryButton onClick={askUse} disabled={isBusy} aria-describedby={isReady ? undefined : 'mail-design-not-ready'} className={HEADER_ACTION} data-design-use="">{t('studio.mailDesigns.useThis')}</PrimaryButton>}
            </div>
          )}
        </div>
      </header>
      <SaidHere isResult>{said && <p dir="auto" className="rounded-md bg-fill-selected px-3 py-2 text-label-sm wrap-anywhere" data-design-done="">{said}</p>}</SaidHere>
      {error !== null && <Problem error={error} reading={reading} onRetry={again} />}
      {asks === null && <Refused error={refused} problemOf={designProblem} />}
      {!written && error === null && <LoadingRows label={t('studio.mailDesigns.readingOne')} />}
      {page && written && (
        <>
          {!page.mayWrite && <Notice tone="info"><span data-design-note="read">{t('studio.mailDesigns.note.read')}</span></Notice>}
          {isBehind && (
            <Notice tone="info">
              <div className="flex min-w-0 flex-wrap items-center gap-3" data-design-note="behind">
                <span>{t('studio.mailDesigns.note.behind')}</span>
                <SecondaryButton className={SMALL} onClick={of.dropMine}>{t('studio.mailDesigns.note.theirs')}</SecondaryButton>
                <SecondaryButton className={SMALL} onClick={of.keepMine}>{t('studio.mailDesigns.note.mine')}</SecondaryButton>
              </div>
            </Notice>
          )}
          {!isReady && page.mayWrite && (
            <div id="mail-design-not-ready" className="flex min-w-0 flex-col gap-1 text-label-sm text-destructive" data-design-not-ready="">
              {size?.isTooLarge && <p>{t('studio.mailDesigns.note.tooLarge', { kb: formatNumber(Math.ceil(size.bytes / 1_000)), most: formatNumber(MAIL_DESIGN_LIMITS.mailBytes / 1_000) })}</p>}
              <p>{t('studio.mailDesigns.note.notReady')}</p>
            </div>
          )}
          <div ref={columns} className="grid min-w-0 items-start gap-4 lg:grid-cols-2 xl:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)_minmax(0,1fr)]">
            <Look written={written} change={isBusy ? null : change} wrong={wrong} clean={clean} fronts={page.fronts} settingsHref={settingsHref} />
            {drawn && <Preview design={drawn} screen={screen} onScreen={setScreen} />}
            <div className="flex min-w-0 flex-col gap-4 lg:max-xl:col-span-2">
              {page.info.waiting !== null && (
                <Waiting
                  client={client} orgId={orgId} page={page} busy={isBusy}
                  onSign={(keyId, signature) => on('sign', t('studio.mailDesigns.done.used', { number: formatNumber(page.info.waiting!) }), ({ revision }) => client.call('studio.mailDesigns.sign', { params, body: { revision, keyId, ...(signature !== undefined && { signature }) } }))}
                  onWithdraw={() => on('withdraw', t('studio.mailDesigns.done.withdrawn'), ({ revision }) => client.call('studio.mailDesigns.withdraw', { params, body: { revision } }))}
                />
              )}
              <Versions orgId={orgId} page={page} busy={isBusy || isChanged} onBack={(to) => on('back', t('studio.mailDesigns.done.back', { number: formatNumber(to) }), ({ revision }) => client.call('studio.mailDesigns.goBack', { params, body: { revision, to } }))} />
              {page.mayWrite && (
                <div className="flex min-w-0 flex-wrap gap-2">
                  {(isChanged || (page.draft && page.info.number !== null)) && <SecondaryButton className={SMALL} disabled={isBusy} onClick={() => setAsks('discard')} data-design-discard="">{t('studio.mailDesigns.discard.press')}</SecondaryButton>}
                  <SecondaryButton className={`${SMALL} text-destructive`} disabled={isBusy} onClick={() => setAsks('delete')} data-design-delete="">{t('studio.mailDesigns.delete.press')}</SecondaryButton>
                </div>
              )}
            </div>
          </div>
        </>
      )}
      {page && asks === 'use' && (
        <Ask
          name="use" title={t('studio.mailDesigns.ask.use', { number: formatNumber(page.next) })} press={t('studio.mailDesigns.useThis')} pressing={t('studio.mailDesigns.taking')} busy={isBusy} error={refused} onClose={() => setAsks(null)}
          onPress={page.key ? doUse : null}
        >
          {page.key ? <p dir="auto" className="wrap-anywhere">{t(page.key.heldBy === 'studio' ? 'studio.mailDesigns.ask.useAbout' : 'studio.mailDesigns.ask.useElsewhere', { key: page.key.name })}</p>
            : <p data-no-key="">{t('studio.mailDesigns.refused.noKey')} <ShellLink href={mailDesignKeyPath(slug)} className={LINK}>{t('studio.releases.need.key.link')}</ShellLink></p>}
          <p>{t('studio.mailDesigns.ask.useRecent', { count: STUDIO_MAIL_DESIGN_LIMITS.recentMinutes })}</p>
        </Ask>
      )}
      {page && asks === 'discard' && (
        <Ask
          name="discard" title={t('studio.mailDesigns.discard.title')} press={t('studio.mailDesigns.discard.press')} pressing={t('studio.mailDesigns.discard.press')} busy={isBusy} error={refused} onClose={() => setAsks(null)}
          onPress={() => {
            of.dropMine()
            // a design that was never in use keeps its last saved draft: there is nothing else to show
            if (page.draft && page.info.number !== null) on('discard', t('studio.mailDesigns.done.discarded'), ({ revision }) => client.call('studio.mailDesigns.discard', { params, body: { revision } }))
            else { setAsks(null); setSaid(t('studio.mailDesigns.done.discarded')) }
          }}
        >
          <p>{t(page.info.number === null ? 'studio.mailDesigns.discard.aboutTyped' : 'studio.mailDesigns.discard.about', { number: formatNumber(page.info.number ?? 0) })}</p>
        </Ask>
      )}
      {page && asks === 'delete' && (
        <Ask
          name="delete" title={t('studio.mailDesigns.delete.title', { title: page.info.title })} press={t('studio.mailDesigns.delete.press')} pressing={t('studio.mailDesigns.delete.pressing')} busy={isBusy} error={refused} onClose={() => setAsks(null)}
          onPress={() => void run('delete', async () => {
            const go = wayFromHere()
            await untilGone(once('delete', () => client.call('studio.mailDesigns.delete', { params })))
            of.dropMine()
            go(settingsHref, { replace: true })
          })}
        >
          <p>{t('studio.mailDesigns.delete.about')}</p>
        </Ask>
      )}
    </div>
  )
}

/** Before a step that other people see. `onPress`: null when it cannot be done now. */
function Ask({ name, title, press, pressing, busy, error, onPress, onClose, children }: { name: string; title: string; press: string; pressing: string; busy: boolean; error: unknown; onPress: (() => void) | null; onClose(): void; children: React.ReactNode }) {
  const { t } = useTranslation()
  return (
    <SettingsDialog
      name={`mail-design-${name}`} title={title} busy={busy} onClose={onClose} onSubmit={() => onPress?.()}
      actions={<><SecondaryButton onClick={onClose} disabled={busy}>{t('common.cancel')}</SecondaryButton>{onPress && <PrimaryButton type="submit" disabled={busy} data-design-sure="">{busy ? pressing : press}</PrimaryButton>}</>}
    >
      <div className="flex min-w-0 flex-col gap-2 text-label-sm">{children}</div>
      <Refused error={error} problemOf={designProblem} stays />
    </SettingsDialog>
  )
}

export default function DesignPage({ designId }: { designId: string }) {
  const { orgId, slug } = useCurrentOrg()
  return <DesignView client={platform} orgId={orgId} slug={slug} designId={designId} />
}
