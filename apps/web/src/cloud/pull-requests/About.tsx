/** What stands at the Git host beside the changes: the text, the commits, the checks and who looks at it. */
import { useEffect, useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronRight, CircleAlert, CircleCheck, CircleDashed, CircleMinus, CircleX, ExternalLink, Eye, MessageSquare, type LucideIcon } from 'lucide-react'
import type { PullRequestCheck, PullRequestPageAnswer } from '@nexgile/platform-client'
import { formatDateTime, formatNumber, formatRelative } from '../../format'
import { LoadingStatus } from '../../shell/LoadingState'
import { CARD, FOCUS, LINK } from '../looks'
import { Marks } from './Marks'
import { NotRead } from './parts'
import { useCommits, type At, type PullRequestClient } from './use-pull-requests'
import { ConversationCard } from './writing/ConversationCard'
import { DraftCard } from './writing/DraftCard'
import { RepairButton, RepairLine } from './writing/Repair'
import type { Writing } from './writing/use-writing'
import { CHECK_KEYS, CHECKS_KEYS, nameOf, REVIEWER_KEYS } from './words'
import { useDrawnEachMinute } from '../../shell/use-now'

const CHECK_LOOK: Readonly<Record<PullRequestCheck['state'], readonly [LucideIcon, string]>> = { passed: [CircleCheck, 'text-success'], failed: [CircleX, 'text-destructive'], pending: [CircleDashed, 'text-info'], skipped: [CircleMinus, 'text-secondary'] }
const REVIEWER_LOOK: Readonly<Record<PullRequestPageAnswer['reviewers'][number]['state'], readonly [LucideIcon, string]>> = {
  asked: [Eye, 'text-secondary'], approved: [CircleCheck, 'text-success'], changes_requested: [CircleAlert, 'text-destructive'], commented: [MessageSquare, 'text-secondary'],
}
/** What failed stands first, then what still runs. */
const CHECK_ORDER: readonly PullRequestCheck['state'][] = ['failed', 'pending', 'passed', 'skipped']

interface Fold {
  name: 'talk' | 'commits' | 'checks' | 'reviewers'
  title: string
  note: string
  inside(): ReactNode
}
/** Beside each other in one row, one open at a time: the changes stay near. */
function Folds({ all }: { all: readonly Fold[] }) {
  const id = useId()
  const [open, setOpen] = useState<Fold['name'] | null>(null)
  const shown = all.find((one) => one.name === open)
  return (
    <div className="border-t border-border">
      <div className="flex min-w-0 flex-wrap gap-x-2 px-2 py-0.5">
        {all.map(({ name, title, note }) => (
          <button key={name} type="button" aria-expanded={name === open} aria-controls={name === open ? id : undefined} onClick={() => setOpen(name === open ? null : name)} className={`flex min-h-9 min-w-0 cursor-pointer items-center gap-1.5 rounded-md px-2 text-label max-sm:min-h-11 ${FOCUS}`} data-fold={name}>
            <ChevronRight aria-hidden="true" className={`size-4 shrink-0 text-secondary ${name === open ? 'rotate-90' : 'rtl:rotate-180'}`} />
            <span className="font-medium">{title}</span><span className="min-w-0 truncate text-label-sm text-secondary">{note}</span>
          </button>
        ))}
      </div>
      {shown && <div id={id} className="px-4 pt-1 pb-3" data-fold-open={shown.name}>{shown.inside()}</div>}
    </div>
  )
}

function Commits({ client, at, head }: { client: PullRequestClient; at: At; head: string }) {
  useDrawnEachMinute()
  const { t } = useTranslation()
  const read = useCommits(client, at, head)
  if (read.error !== null) return <NotRead error={read.error} reading={read.reading} onRetry={read.again} />
  if (!read.value || read.isOther) return <LoadingStatus>{t('web.pullRequests.commits.reading')}</LoadingStatus>
  const { commits, isMore } = read.value
  return (
    <>
      <ol role="list" className="flex max-h-96 flex-col gap-1.5 overflow-y-auto text-label-sm" tabIndex={0} aria-label={t('web.pullRequests.commits.title')} data-commits={commits.length}>
        {commits.map(({ sha, title, author, at: when }) => (
          <li key={sha} className="flex min-w-0 flex-wrap items-baseline gap-x-2">
            <code className="font-mono text-mono-ui text-tertiary">{sha.slice(0, 7)}</code>
            <span dir="auto" className="min-w-0 flex-1 basis-60 wrap-anywhere">{nameOf(title)}</span>
            <span className="text-secondary">{author && nameOf(author)}{when && <> · <time dateTime={when} title={formatDateTime(when)}>{formatRelative(when)}</time></>}</span>
          </li>
        ))}
      </ol>
      {isMore && <p className="pt-1.5 text-label-sm text-secondary">{t('web.pullRequests.commits.more', { count: commits.length, number: formatNumber(commits.length) })}</p>}
    </>
  )
}

/** React 18 does not know `inert`: with a string it writes it. A link that nobody sees takes no focus. */
const inertIf = (is: boolean): object => (is ? { inert: '' } : {})

/** More than this is folded, so that the changes are near. */
const SHORT_TEXT = 400

/** What was said about all of it, and beside files that the page does not show. */
function Talk({ writing, host }: { writing: Writing; host: string }) {
  const { t } = useTranslation()
  const { talk, general, own, store, name, startRepair, answerTo, mayComment } = writing
  if (talk.error !== null) return <NotRead error={talk.error} reading={talk.reading} onRetry={talk.again} />
  if (!talk.value || talk.isOther) return <LoadingStatus>{t('web.pullRequests.talk.reading')}</LoadingStatus>
  return (
    <div className="flex min-w-0 flex-col gap-2" data-talk={general.length}>
      {general.length === 0 && <p className="text-label-sm text-secondary">{t('web.pullRequests.talk.none')}</p>}
      <ul role="list" className="flex min-w-0 flex-col gap-2">
        {general.map((conversation) => {
          const { key, comments } = conversation
          const mine = key === null ? [] : own.comments.filter(({ known, at }) => (known ? known.replyTo : at && 'replyTo' in at ? at.replyTo : null) === key)
          return (
            <ConversationCard key={key ?? comments[0]!.id} conversation={conversation} host={host} isApart hasFindings={false} onAnswer={mayComment ? answerTo : undefined} startRepair={startRepair}>
              {mine.length > 0 ? mine.map(({ id }) => <DraftCard key={id} store={store} id={id} name={name} host={host} startRepair={startRepair} />) : undefined}
            </ConversationCard>
          )
        })}
      </ul>
      {talk.value.isMore && <p className="text-label-sm text-secondary">{t('web.pullRequests.talk.more', { host })}</p>}
    </div>
  )
}

export function About({ client, at, page, head, host, writing }: { client: PullRequestClient; at: At; page: PullRequestPageAnswer; head: string; host: string; writing: Writing }) {
  const { t } = useTranslation()
  const { body, isBodyCut, checks, checksAre, reviewers, commits } = page
  const isLong = body.length > SHORT_TEXT || body.split('\n').length > 7
  const [isWhole, setWhole] = useState(!isLong)
  useEffect(() => { if (!isLong) setWhole(true) }, [isLong])
  const count = (state: PullRequestCheck['state']) => checks.filter((check) => check.state === state).length
  const ordered = [...checks].sort((a, b) => CHECK_ORDER.indexOf(a.state) - CHECK_ORDER.indexOf(b.state))
  const repairs = writing.own.answer?.head === head ? writing.own.answer.repairs : []
  const folds: Fold[] = [
    { name: 'talk', title: t('web.pullRequests.talk.title'), note: writing.talk.value && !writing.talk.isOther ? formatNumber(writing.general.length) : '', inside: () => <Talk writing={writing} host={host} /> },
    { name: 'commits', title: t('web.pullRequests.commits.title'), note: commits === null ? '' : formatNumber(commits), inside: () => <Commits client={client} at={at} head={head} /> },
    {
      name: 'checks', title: t('web.pullRequests.checks.title'),
      note: checks.length === 0 ? t(CHECKS_KEYS[checksAre]) : (['failed', 'pending', 'passed', 'skipped'] as const).filter((state) => count(state) > 0).map((state) => `${t(CHECK_KEYS[state])} ${formatNumber(count(state))}`).join(' · '),
      inside: () => (
        checks.length === 0 ? <p className="text-label-sm text-secondary">{t('web.pullRequests.checks.noNames')}</p> : (
          <ul role="list" className="flex max-h-96 flex-col gap-1.5 overflow-y-auto text-label-sm" tabIndex={0} aria-label={t('web.pullRequests.checks.title')} data-checks={checks.length}>
            {ordered.map(({ name, state, url }, n) => {
              const [Icon, look] = CHECK_LOOK[state]
              const repair = repairs.find((one) => one.check === name)?.repair ?? null
              return (
                <li key={n} className="flex min-w-0 flex-wrap items-start gap-2" data-check={state}>
                  <Icon aria-hidden="true" className={`mt-0.5 size-4 shrink-0 ${look}`} />
                  <span className="min-w-0 wrap-anywhere">{url && /^https?:\/\//i.test(url) ? <a href={url} target="_blank" rel="noopener noreferrer" className={LINK}>{nameOf(name)}<ExternalLink aria-hidden="true" className="ms-1 inline size-3.5" /></a> : nameOf(name)} <span className="text-secondary">{t(CHECK_KEYS[state])}</span></span>
                  <RepairLine repair={repair} />
                  {state === 'failed' && writing.startRepair && <RepairButton about={{ kind: 'check', name }} repair={repair} host={host} start={writing.startRepair} />}
                </li>
              )
            })}
          </ul>
        )
      ),
    },
    {
      name: 'reviewers', title: t('web.pullRequests.reviewer.title'), note: formatNumber(reviewers.length),
      inside: () => (
        reviewers.length === 0 ? <p className="text-label-sm text-secondary">{t('web.pullRequests.reviewer.none')}</p> : (
          <ul role="list" className="flex flex-col gap-1.5 text-label-sm">
            {reviewers.map(({ name, state, isTeam, isMe }, n) => {
              const [Icon, look] = REVIEWER_LOOK[state]
              return <li key={n} className="flex min-w-0 items-start gap-2"><Icon aria-hidden="true" className={`mt-0.5 size-4 shrink-0 ${look}`} /><span className="min-w-0 wrap-anywhere"><span className="font-medium">{isTeam ? t('web.pullRequests.reviewer.team', { name: nameOf(name) }) : isMe ? t('web.pullRequests.reviewer.me', { name: nameOf(name) }) : nameOf(name)}</span> <span className="text-secondary">{t(REVIEWER_KEYS[state])}</span></span></li>
            })}
          </ul>
        )
      ),
    },
  ]
  return (
    <section aria-label={t('web.pullRequests.text.title')} className={`${CARD} flex flex-col`} data-about="">
      <div className="flex min-w-0 flex-col gap-2 px-4 py-3">
        <h2 className="text-label font-semibold">{t('web.pullRequests.text.title')}</h2>
        {body.trim() === '' ? <p className="text-label-sm text-secondary" data-no-text="">{t('web.pullRequests.text.none')}</p> : (
          <>
            <div id="pull-request-text" className={isWhole ? '' : 'max-h-28 overflow-hidden'} style={isWhole ? undefined : { maskImage: 'linear-gradient(to bottom, black 60%, transparent)' }} {...inertIf(!isWhole)}><Marks text={body} /></div>
            {isLong && <button type="button" aria-expanded={isWhole} aria-controls="pull-request-text" className={`${LINK} min-h-8 self-start max-sm:min-h-11`} onClick={() => setWhole(!isWhole)} data-whole-text="">{t(isWhole ? 'web.pullRequests.text.less' : 'web.pullRequests.text.more')}</button>}
            {isBodyCut && isWhole && <p className="text-label-sm text-secondary">{t('web.pullRequests.text.cut', { host })}</p>}
          </>
        )}
      </div>
      <Folds all={folds} />
    </section>
  )
}
