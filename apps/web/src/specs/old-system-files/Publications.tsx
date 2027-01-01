/** OLD-7: what was published: its numbers, what is different from the time before, and its files for as long as they are kept. */
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Download, LoaderCircle } from 'lucide-react'
import { OLD_SYSTEM_FILE_LIMITS, type OldSystemChangedRules, type OldSystemFileChanges, type OldSystemFilesView, type OldSystemPublication } from '@nexgile/platform-client'
import { formatBytes, formatDate, formatList, formatNumber } from '../../format'
import { Notice, SECONDARY_BUTTON_CLASS } from '../../pages/page-parts'
import { useKeptOpen } from '../../shell/kept-place'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_BADGE, SPECS_LINK_ACTION, SPECS_LINK_WRAP, SPECS_LIST } from '../components/specs-styles'
import type { SpecsClient } from '../hooks/useSpecsProject'
import type { ProjectParams } from '../old-system/useOldSystem'
import { changesIn, changesWords, FAILURE_KEYS, filePath, FORM_KEYS, isWorking, ONE_CHANGE_KEYS, publishProblem, RULES_KEYS, type PublishProblem } from './model'

export interface PublicationsProps {
  client: SpecsClient
  params: ProjectParams
  systemId: string
  publications: OldSystemFilesView['publications']
  userId: string | null
  /** Where the rules of a feature are read. */
  featureHref(name: string): string
}

/** The rules that are different, the first ones of them. */
export function ChangedRules({ found }: { found: OldSystemChangedRules }) {
  const { t } = useTranslation()
  const { rules, changes } = found
  const more = changes ? changesIn(changes) - rules.length : 0
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <ul role="list" className={`${SPECS_LIST} max-h-80 overflow-y-auto`} data-publish-changed={rules.length}>
        {rules.map((r) => (
          <li key={`${r.id} ${r.change}`} className="flex min-w-0 flex-col gap-1 px-3 py-2 text-label-sm" data-publish-change={r.change}>
            <span className="flex min-w-0 flex-wrap items-center gap-2 text-foreground/70">
              <span className={`${SPECS_BADGE} text-foreground`}>{t(ONE_CHANGE_KEYS[r.change])}</span>
              <span className="min-w-0 wrap-anywhere"><bdi>{[r.ref, r.area].filter(Boolean).join(' · ')}</bdi></span>
            </span>
            <span className="wrap-anywhere">{r.text === null ? <span className="text-foreground/70">{t('specs.oldSystemFiles.changes.noText')}</span> : <bdi>{r.text}</bdi>}</span>
          </li>
        ))}
      </ul>
      {more > 0 && <p className="text-label-sm text-foreground/70">{t('specs.oldSystemFiles.changes.more', { count: more, number: formatNumber(more) })}</p>}
    </div>
  )
}

/** `before`: the number of the publication it is compared with; null when that one is not in the list any more. */
function Changes({ client, at, changes, before }: { client: SpecsClient; at: ProjectParams & { systemId: string; publicationId: string }; changes: OldSystemFileChanges; before: number | null }) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const [open, setOpen] = useKeptOpen(`publication.${at.publicationId}`)
  const [found, setFound] = useState<OldSystemChangedRules | null>(null)
  const [problem, setProblem] = useState<PublishProblem | null>(null)
  const [asked, setAsked] = useState(0)
  const { orgId, projectId, systemId, publicationId } = at
  useEffect(() => {
    if (!open || found) return
    let isMine = true
    setProblem(null)
    client.call('specs.oldSystemFiles.changes', { params: { orgId, projectId, systemId, publicationId } }).then(
      (next) => isMine && setFound(next),
      (error) => isMine && setProblem(publishProblem(error)),
    )
    return () => {
      isMine = false
    }
  }, [client, orgId, projectId, systemId, publicationId, open, found, asked])
  // two of one day have the same date: the number says which one is meant
  const than = { date: formatDate(changes.since), ...(before !== null && { number: formatNumber(before) }) }
  const words = changesWords(changes, t)
  if (words.length === 0) return <p data-publish-since="0">{t(before === null ? 'specs.oldSystemFiles.changes.none' : 'specs.oldSystemFiles.changes.noneNumber', than)}</p>
  return (
    <div className="flex min-w-0 flex-col gap-2" data-publish-since={changesIn(changes)}>
      <p className="wrap-anywhere">
        {t(before === null ? 'specs.oldSystemFiles.changes.since' : 'specs.oldSystemFiles.changes.sinceNumber', { ...than, changes: formatList(words, { locale: i18n.language || 'en' }) })}{' '}
        <button type="button" className={SPECS_LINK_ACTION} aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)} data-publish-show="">{t(open ? 'specs.oldSystemFiles.changes.hide' : 'specs.oldSystemFiles.changes.show')}</button>
      </p>
      <div id={id} hidden={!open} className="min-w-0">
        {problem ? <SpecsProblemNotice problem={problem} onRetry={() => setAsked((n) => n + 1)} /> : found ? <ChangedRules found={found} /> : <SkeletonRows rows={3} label={t('specs.oldSystemFiles.changes.loading')} />}
      </div>
    </div>
  )
}

export function PublicationItem({ client, params, systemId, one, before = null, userId, featureHref }: Omit<PublicationsProps, 'publications'> & { one: OldSystemPublication; before?: number | null }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const n = (count: number) => ({ count, number: formatNumber(count) })
  const { holds, areas } = one
  const more = areas ? areas.count - areas.names.length : 0
  const named = areas && (areas.names.length === 0 ? t('specs.oldSystemFiles.now.areas', n(areas.count)) : more > 0 ? t('specs.oldSystemFiles.list.areasMore', { ...n(more), names: areas.names.join(', ') }) : formatList(areas.names, { locale }))
  const when = formatDate(one.createdAt)
  return (
    <li className="flex min-w-0 flex-col gap-2 p-3 text-label-sm sm:p-4" data-publication={one.number} data-state={one.state}>
      <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h4 className="min-w-0 text-label font-medium wrap-anywhere">
          {t('specs.oldSystemFiles.list.numberOf', { number: formatNumber(one.number) })}: {t(RULES_KEYS[one.rules])}{named && <>, <bdi>{named}</bdi></>}
        </h4>
        <span className="min-w-0 text-foreground/70 wrap-anywhere">{one.by ? t('specs.oldSystemFiles.list.by', { when, name: one.by.name }) : when}</span>
      </div>
      {isWorking(one) && (
        <p className="flex items-start gap-2"><LoaderCircle aria-hidden="true" className="mt-0.5 size-4 shrink-0 motion-safe:animate-spin" /><span>{t(one.by?.id === userId ? 'specs.oldSystemFiles.list.making' : 'specs.oldSystemFiles.list.makingOther')}</span></p>
      )}
      {one.state === 'failed' && (
        <div data-publish-failed={one.failure ?? 'failed'}>
          <Notice tone="error">
            {t(FAILURE_KEYS[one.failure ?? 'failed'])}
            {one.failedRule && <> <ShellLink href={featureHref(one.failedRule.feature)} className={SPECS_LINK_WRAP} data-publish-rule="">{one.failedRule.ref ? t('specs.oldSystemFiles.failed.secretRuleRef', { ref: one.failedRule.ref }) : t('specs.oldSystemFiles.failed.secretRule')}</ShellLink></>}
          </Notice>
        </div>
      )}
      {holds && (
        <>
          <p className="wrap-anywhere" data-publish-numbers="">
            {[t('specs.oldSystemFiles.list.rules', n(holds.rules)), t('specs.oldSystemFiles.list.confirmed', { number: formatNumber(holds.confirmed) }), ...(holds.differences > 0 ? [t('specs.oldSystemFiles.list.differences', n(holds.differences))] : [])].join(' · ')}
          </p>
          {holds.hidden > 0 && <p className="text-foreground/70 wrap-anywhere" data-publish-left-out={holds.hidden}>{t('specs.oldSystemFiles.list.hidden', n(holds.hidden))}</p>}
        </>
      )}
      {one.changes && <Changes client={client} at={{ ...params, systemId, publicationId: one.id }} changes={one.changes} before={before} />}
      {one.state === 'ready' && (
        one.files.length === 0 ? (
          <p className="text-foreground/70" data-publish-gone="">{t('specs.oldSystemFiles.list.gone', { count: OLD_SYSTEM_FILE_LIMITS.keptDays })}</p>
        ) : !one.mayDownload ? (
          <p className="text-foreground/70" data-publish-closed="">{t('specs.oldSystemFiles.list.closed')}</p>
        ) : (
          <>
            <ul role="list" className="flex min-w-0 flex-wrap gap-2">
              {one.files.map((f) => (
                <li key={f.form}>
                  <a href={filePath(params, systemId, one.id, f.form)} download={f.name} className={`${SECONDARY_BUTTON_CLASS} gap-2`} data-publish-file={f.form}><Download aria-hidden="true" className="size-4" />{t('specs.oldSystemFiles.list.download', { form: t(FORM_KEYS[f.form]), size: formatBytes(f.bytes) })}</a>
                </li>
              ))}
            </ul>
            <p className="text-foreground/70 wrap-anywhere">
              {t('specs.oldSystemFiles.list.until', { date: formatDate(one.expiresAt) })}
              {one.check && <> {t('specs.oldSystemFiles.list.check')}: <code className="font-mono" data-publish-check="">{one.check}</code></>}
            </p>
          </>
        )
      )}
    </li>
  )
}

export function Publications({ publications, ...rest }: PublicationsProps) {
  const { t } = useTranslation()
  const id = useId()
  const newest = publications[0]
  // read aloud when the newest one ends, and not when the page opens
  const [said, setSaid] = useState('')
  const before = useRef(newest && { id: newest.id, isWorking: isWorking(newest) })
  useEffect(() => {
    const was = before.current
    before.current = newest && { id: newest.id, isWorking: isWorking(newest) }
    if (!newest) return
    if (isWorking(newest)) setSaid(was?.id === newest.id ? '' : t('specs.oldSystemFiles.list.makingOther'))
    else if (was?.id === newest.id && was.isWorking) setSaid(t(newest.state === 'ready' ? 'specs.oldSystemFiles.list.ready' : FAILURE_KEYS[newest.failure ?? 'failed']))
  }, [newest, t])
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-3 border-t border-border pt-4" data-publications={publications.length}>
      <h3 id={id} className="text-label-lg font-semibold">{t('specs.oldSystemFiles.list.title')}</h3>
      <p role="status" className="sr-only" data-publish-said="">{said}</p>
      {publications.length === 0 ? <p className="text-label-sm text-foreground/70">{t('specs.oldSystemFiles.list.none')}</p> : <ul role="list" className={SPECS_LIST}>{publications.map((one) => <PublicationItem key={one.id} one={one} before={publications.find((p) => p.createdAt === one.changes?.since)?.number ?? null} {...rest} />)}</ul>}
    </section>
  )
}
