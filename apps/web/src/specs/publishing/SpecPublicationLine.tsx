/**
 * The line on a spec's page that says where its approved version is published (SRC-17, docs/specs/publishing.md): in which
 * space or folder, with a link to the page; which version of each document is there, and which one is being worked on again;
 * and what is in the way. Everyone who reads the spec sees it. An Admin of the project publishes now, tries again, says yes
 * to sources that only some people can read, or takes the spec out. Nothing is shown when the project publishes nowhere.
 *
 * On a page with the menu of a document (PGE-2) the Admin's buttons are entries of it, and what waits for the Admin is a card.
 */
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { BookUp, BookX, ExternalLink } from 'lucide-react'
import type { SpecPublication } from '@nexgile/platform-client'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { formatDate, formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { useWhoCan } from '../components/only-read'
import { SpecsProblemNotice } from '../components/parts'
import { useDocumentAlerts } from '../editor/DocumentAlerts'
import { SaidProblem, useInDocumentMenu } from '../editor/document-menu'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { whenWords } from '../knowledge/sources-model'
import type { SpecsProblem } from '../specs-errors'
import { actionsOf, DOCUMENT_KEYS, failureWords, isShown, PUBLICATION_STATE_KEYS, publishingProblem } from './model'
import { usePublication } from './usePublication'
import { serverNow } from '../../server-clock'

type Acting = 'publish' | 'stop'

function OutsideLink({ href, children, ...rest }: { href: string; children: ReactNode; 'data-publication-link'?: string }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer nofollow" referrerPolicy="no-referrer" className="inline-flex min-h-6 max-w-full items-center gap-1 underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-accent" {...rest}>
      <span className="min-w-0 wrap-anywhere">{children}</span>
      <ExternalLink aria-hidden="true" className="size-3.5 shrink-0" />
    </a>
  )
}

export interface PublicationViewProps {
  publication: SpecPublication & { target: NonNullable<SpecPublication['target']> }
  now: number
  locale: string
  acting: Acting | null
  problem: SpecsProblem | null
  /** The buttons are entries of the page's menu. */
  isInMenu?: boolean
  onPublish(): void
  onStop(): void
}

export function PublicationView({ publication: p, now, locale, acting, problem, isInMenu = false, onPublish, onStop }: PublicationViewProps) {
  const { t } = useTranslation()
  const who = useWhoCan()
  const id = useId()
  const { publish, stop } = actionsOf(p)
  const failure = p.state === 'failed' ? failureWords(p) : null
  const serious = p.state === 'failed' && p.nextTryAt === null
  const button = (action: Acting, label: string, run: () => void) => (
    // not `disabled`: the button would lose the focus of the person who just pressed it
    <SecondaryButton className="min-h-8 !px-3 !text-label-sm aria-disabled:cursor-not-allowed aria-disabled:opacity-50" aria-disabled={acting !== null || undefined} aria-describedby={`${id}-state`} onClick={() => acting === null && run()} data-publication-action={action}>
      {label}
    </SecondaryButton>
  )
  return (
    <section
      aria-label={t('specs.publishing.spec.label')}
      className={`flex min-w-0 flex-col gap-2 rounded-md border px-3 py-2 text-label-sm ${serious ? 'border-destructive/40' : 'border-border'} bg-foreground/[0.03]`}
      data-publication={p.state}
    >
      <div className="flex min-w-0 items-start gap-2">
        <BookUp aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-foreground/70" />
        <div id={`${id}-state`} role="status" className="flex min-w-0 flex-col gap-1">
          <p className="wrap-anywhere">{who(PUBLICATION_STATE_KEYS[p.state], { place: p.target.place.name })}</p>
          {failure && <p className={serious ? 'text-destructive' : ''} data-publication-problem={p.problem ?? ''}>{t(failure.key, failure.values)}</p>}
          {p.nextTryAt && <p className="text-foreground/70" data-publication-next="">{t('specs.publishing.spec.nextTry', { when: whenWords(p.nextTryAt, now, locale) })}</p>}
          {p.state === 'asks' && <p data-publication-limited={p.limitedSources}>{t('specs.publishing.spec.limited', { count: p.limitedSources, number: formatNumber(p.limitedSources, { locale }), place: p.target.place.name })}</p>}
          {p.edits && <p data-publication-edits={p.edits.open}>{t('specs.publishing.spec.edits', { count: p.edits.open, number: formatNumber(p.edits.open, { locale }), date: formatDate(p.edits.until, { locale }) })}</p>}
          {!p.enabled && <p className="text-foreground/70" data-publication-off="">{t('specs.publishing.off')}</p>}
        </div>
      </div>
      {p.documents.length > 0 && (
        <ul aria-label={t('specs.publishing.spec.pages')} className="flex min-w-0 flex-col gap-1.5 ps-6">
          {p.url && (
            <li><OutsideLink href={p.url} data-publication-link="spec">{t('specs.publishing.spec.openPage')}</OutsideLink></li>
          )}
          {p.documents.map(d => (
            <li key={d.kind} className="flex min-w-0 flex-wrap items-baseline gap-x-2" data-publication-document={d.kind}>
              <OutsideLink href={d.url} data-publication-link={d.kind}>{t(DOCUMENT_KEYS[d.kind])}</OutsideLink>
              <span className="text-foreground/70">{t('specs.publishing.spec.version', { version: formatNumber(d.version, { locale }), date: formatDate(d.approvedAt, { locale }) })}</span>
              {d.newerVersion && <span className="text-foreground/70" data-publication-newer="">{t('specs.publishing.spec.newer')}</span>}
            </li>
          ))}
        </ul>
      )}
      {(publish || stop) && !isInMenu && (
        <div className="flex flex-wrap gap-2 ps-6">
          {publish && button('publish', t(acting === 'publish' ? 'specs.publishing.spec.asking' : publish), onPublish)}
          {stop && button('stop', t(acting === 'stop' ? 'specs.publishing.spec.stopping' : 'specs.publishing.spec.stop'), onStop)}
        </div>
      )}
      <SpecsProblemNotice problem={problem} />
    </section>
  )
}

export function SpecPublicationLine({ client, orgId, specId, refreshKey }: { client: SpecsClient; orgId: string; specId: string; refreshKey: unknown }) {
  const { t, i18n } = useTranslation()
  const { publication, isReading, reload, replace } = usePublication(client, orgId, specId, refreshKey)
  const [acting, setActing] = useState<Acting | null>(null)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const box = useRef<HTMLDivElement>(null)
  const [acted, setActed] = useState(0)

  // the button that was pressed may be gone with the new state
  useEffect(() => {
    if (acted > 0 && isFocusLost()) box.current?.focus()
  }, [acted])

  /** `isSaid`: the menu says what went wrong, at the bar. */
  async function act(kind: Acting, isSaid = false) {
    setActing(kind)
    setProblem(null)
    try {
      const params = { orgId, specId }
      const limited = publication?.state === 'asks' ? { acceptLimitedSources: publication.limitedSources } : {}
      replace(kind === 'stop' ? await client.call('specs.publication.stop', { params }) : await client.call('specs.publication.publish', { params, body: limited }))
    } catch (error) {
      void reload()
      if (isSaid) throw new SaidProblem(publishingProblem(error))
      setProblem(publishingProblem(error))
    } finally {
      setActing(null)
      setActed(n => n + 1)
    }
  }

  const { publish, stop } = isShown(publication) ? actionsOf(publication) : { publish: null, stop: false }
  const place = isShown(publication) ? publication.target.place.name : ''
  const failure = isShown(publication) && publication.state === 'failed' ? failureWords(publication) : null
  const isInMenu = useInDocumentMenu('publication', [
    publish !== null && { id: 'publish', group: 'repository', order: 110, icon: BookUp, label: t(publish), busy: acting !== null, data: { 'data-publication-action': 'publish' }, onSelect: () => act('publish', true) },
    stop && { id: 'stop-publishing', group: 'repository', order: 111, icon: BookX, label: t('specs.publishing.spec.stop'), busy: acting !== null, data: { 'data-publication-action': 'stop' }, onSelect: () => act('stop', true) },
  ])
  useDocumentAlerts('publication', [
    publish !== null && isShown(publication) && publication.state === 'asks' && {
      id: 'publication', weight: 55, kind: 'question', title: t('specs.frame.alert.publish.title', { place }),
      text: t('specs.publishing.spec.limited', { count: publication.limitedSources, number: formatNumber(publication.limitedSources, { locale: i18n.language || 'en' }), place }),
      main: { label: t(publish), onPress: () => act('publish') },
    },
    publish !== null && isShown(publication) && failure !== null && publication.nextTryAt === null && {
      id: 'publication', weight: 55, kind: 'warning', title: t('specs.frame.alert.publishFailed.title', { place }),
      text: t(failure.key, failure.values),
      main: { label: t(publish), onPress: () => act('publish') },
    },
  ], isReading)

  if (!isShown(publication)) return null
  return (
    <div ref={box} tabIndex={-1} className="outline-none">
      <PublicationView publication={publication} now={serverNow()} locale={i18n.language || 'en'} acting={acting} problem={problem} isInMenu={isInMenu} onPublish={() => void act('publish')} onStop={() => void act('stop')} />
    </div>
  )
}
