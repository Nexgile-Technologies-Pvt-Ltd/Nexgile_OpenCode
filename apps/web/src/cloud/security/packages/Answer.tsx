/** Which repositories are affected (SCN-4): the version that is there, what brings it, since when, who looks after it, and the way to a repair. */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import type { PackageAnswer, PackageHit, PackageOverview } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import { formatNumber } from '../../../format'
import { PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { LoadingRows } from '../../../shell/LoadingState'
import { ShellLink } from '../../../shell/ShellLink'
import { useMedia } from '../../../specs/hooks/use-media'
import { securityPath } from '../asked'
import { CARD, LINK, NotRead } from '../parts'
import { stateWord } from '../words'
import type { ReadAnswer } from './use-packages'
import { answerWords, besideWords, counted, hitKey, hitName, namesOf, ownersWords, problemWords, sinceWords, throughWords, versionWords } from './words'

const WIDE = '(min-width: 64rem)'
const NAMED = 3

type NameOf = ReturnType<typeof namesOf>
interface AnswerProps {
  read: ReadAnswer
  overview: PackageOverview | null
  slug: string
  onRepair(hits: readonly PackageHit[] | null): void
  /** Shows the repositories of which something could not be read. */
  onUnread(): void
}

export function Answer({ read, overview, slug, onRepair, onUnread }: AnswerProps) {
  const { t } = useTranslation()
  const id = useId()
  const { value, isOther, error } = read
  const isWide = useMedia(WIDE)
  if (error !== null) return <NotRead error={error} reading={read.reading} onRetry={read.again} />
  if (!value) return <LoadingRows label={t('web.security.packages.answer.looking')} />
  if (value.asked.kind === 'unclear') return null
  const beside = besideWords(t, value)
  const showsSystem = value.systems.length > 1 || (value.asked.kind === 'weakness' && new Set(value.items.map(({ system }) => system)).size > 1)
  const showsName = value.asked.kind === 'weakness'
  const nameOf = namesOf([...value.items, ...(overview?.unread.named ?? [])].map(({ repository }) => repository))
  const rows = value.items.map((hit) => ({ hit, key: hitKey(hit), name: hitName(t, hit, nameOf), action: <Action hit={hit} repository={hitName(t, hit, nameOf)} slug={slug} mayRepair={value.mayRepair && isOfferable(value, hit)} onRepair={() => onRepair([hit])} /> }))
  const about = (hit: PackageHit) => <About hit={hit} name={showsName} system={showsSystem} />
  return (
    <section aria-labelledby={id} aria-busy={isOther || undefined} className={`${CARD} flex flex-col gap-3 p-4 ${isOther ? 'opacity-60' : ''}`} data-answer={isOther ? undefined : value.affected} data-of={value.of}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h2 id={id} className="text-label-lg font-semibold">{answerWords(t, value)}</h2>
          {beside.length > 0 && <p className="text-label-sm text-secondary" data-beside="">{beside.join(' ')}</p>}
        </div>
        {value.mayRepair && value.repairable > 0 && <PrimaryButton onClick={() => onRepair(null)} disabled={isOther} className="min-h-10" aria-haspopup="dialog" data-repair-all={value.repairable}>{counted(t, 'web.security.packages.repair.all', value.repairable)}</PrimaryButton>}
      </div>
      {rows.length > 0 && (isWide ? (
        <table className="w-full table-fixed border-collapse text-start text-label" data-hits={rows.length}>
          <colgroup><col className="w-[26%]" /><col className="w-[15%]" /><col className="w-[17%]" /><col className="w-[16%]" /><col className="w-[15%]" /><col /></colgroup>
          <thead>
            <tr className="border-b border-border text-label-sm text-secondary">
              {(['repository', 'version', 'through', 'since', 'owner'] as const).map((one) => <th key={one} scope="col" className="py-2 pe-3 text-start font-medium">{t(HEADS[one])}</th>)}
              <th scope="col" className="py-2"><span className="sr-only">{t('web.security.packages.head.action')}</span></th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ hit, key, name, action }) => (
              <tr key={key} className="border-b border-border align-top last:border-b-0" data-hit={hit.repository.id} data-hit-version={hit.versions.join(' ')}>
                <th scope="row" className="min-w-0 py-2.5 pe-3 text-start font-normal"><span dir="auto" className="block font-semibold wrap-anywhere">{name}</span>{about(hit)}</th>
                <td className="py-2.5 pe-3 tabular-nums wrap-anywhere" dir="auto">{versionWords(t, hit)}</td>
                <td className="py-2.5 pe-3 wrap-anywhere" dir="auto" data-through="">{throughWords(t, hit)}</td>
                <td className="py-2.5 pe-3" data-since={hit.since}>{sinceWords(t, hit)}</td>
                <td className="py-2.5 pe-3 wrap-anywhere" dir="auto" data-owners="">{ownersWords(t, hit)}</td>
                <td className="py-2 text-end">{action}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <ul role="list" className="flex min-w-0 flex-col" data-hits={rows.length}>
          {rows.map(({ hit, key, name, action }) => (
            <li key={key} className="flex min-w-0 flex-col gap-1.5 border-t border-border py-3" data-hit={hit.repository.id} data-hit-version={hit.versions.join(' ')}>
              <div className="flex min-w-0 items-start justify-between gap-3">
                <div className="min-w-0"><p dir="auto" className="text-label font-semibold wrap-anywhere">{name}</p>{about(hit)}</div>
                {action}
              </div>
              <dl className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-0.5 text-label-sm">
                {([['version', versionWords(t, hit)], ['through', throughWords(t, hit)], ['since', sinceWords(t, hit)], ['owner', ownersWords(t, hit)]] as const).map(([head, says]) => [<dt key={head} className="text-secondary">{t(HEADS[head])}</dt>, <dd key={`${head}-says`} dir="auto" className="wrap-anywhere">{says}</dd>])}
              </dl>
            </li>
          ))}
        </ul>
      ))}
      {value.nextCursor && (
        <div className="flex flex-wrap items-center gap-2 text-label-sm">
          <SecondaryButton onClick={read.more} disabled={read.isReadingMore || isOther} className="min-h-9" data-more-hits="">{t('web.security.packages.more')}</SecondaryButton>
          {read.moreFailed && <span role="alert" className="text-destructive">{t('web.security.packages.moreFailed')}</span>}
        </div>
      )}
      <Foot answer={value} overview={overview} nameOf={nameOf} onUnread={onUnread} />
    </section>
  )
}

const HEADS = {
  repository: 'web.security.packages.head.repository', version: 'web.security.packages.head.version', through: 'web.security.packages.head.through', since: 'web.security.packages.head.since', owner: 'web.security.packages.head.owner',
} as const

/** A person's own word wins: what may stay is not offered, and what an agent has already is not given twice. */
const isOfferable = ({ asked }: PackageAnswer, { isAffected, place, finding }: PackageHit): boolean =>
  isAffected === 'yes' && place.kind === 'main' && !finding?.isGiven && !['accepted', 'not_a_problem'].includes(finding?.state ?? '') && !(asked.kind === 'package' && asked.everyVersion)

/** In which files it stands, and what somebody has to know before they believe the row. */
function About({ hit, name, system }: { hit: PackageHit; name: boolean; system: boolean }) {
  const { t } = useTranslation()
  const files = hit.files.slice(0, NAMED).map((file) => written(file)).join(', ')
  const more = hit.files.length - NAMED
  return (
    <>
      <span dir="auto" className="block text-label-sm text-secondary wrap-anywhere">
        {[name && written(hit.name), system && hit.system, more > 0 ? t('web.security.batch.filesMore', { files, number: formatNumber(more) }) : files, hit.isDev && t('web.security.packages.onlyDev')].filter(Boolean).join(' · ')}
      </span>
      {hit.isAffected === 'maybe' && <span className="block text-label-sm text-info" data-not-sure="">{t(hit.versions.length > 0 ? 'web.security.packages.notSure.git' : 'web.security.packages.notSure.asks')}</span>}
    </>
  )
}

function Action({ hit, repository, slug, mayRepair, onRepair }: { hit: PackageHit; repository: string; slug: string; mayRepair: boolean; onRepair(): void }) {
  const { t } = useTranslation()
  const { finding } = hit
  if (mayRepair) return <SecondaryButton onClick={onRepair} className="min-h-9 shrink-0" aria-haspopup="dialog" aria-label={t('web.security.repair.ofRow', { title: repository })} data-repair-one="">{t('web.security.repair.short')}</SecondaryButton>
  if (!finding) return null
  return (
    <ShellLink href={securityPath(slug, {}, finding.id)} className={`${LINK} inline-flex min-h-9 shrink-0 items-center`} aria-label={t('web.security.packages.findingOf', { state: finding.isGiven ? t('web.security.packages.given') : stateWord(t, finding.state), repository })} data-finding={finding.id} data-given={finding.isGiven ? '' : undefined}>
      {finding.isGiven ? t('web.security.packages.given') : stateWord(t, finding.state)}
    </ShellLink>
  )
}

/** From how much it was answered, and what the answer does not know: by name what could not be read. */
function Foot({ answer, overview, nameOf, onUnread }: { answer: PackageAnswer; overview: PackageOverview | null; nameOf: NameOf; onUnread(): void }) {
  const { t } = useTranslation()
  const seconds = formatNumber(Math.max(0.01, Math.round(answer.seconds * 100) / 100))
  const { files = 0, repositories = 0, named = [] } = overview?.unread ?? {}
  return (
    <p className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-label-sm text-secondary" data-answer-foot="">
      <span>{t('web.security.packages.foot.from', { count: answer.entries, number: formatNumber(answer.entries), seconds })}</span>
      {files > 0 && <><span>{counted(t, 'web.security.packages.foot.files', files)}</span><Unread of={named.filter(({ path }) => path !== null)} nameOf={nameOf} onUnread={onUnread} /></>}
      {repositories > 0 && <><span>{counted(t, 'web.security.packages.foot.repositories', repositories)}</span><Unread of={named.filter(({ path }) => path === null)} nameOf={nameOf} onUnread={onUnread} /></>}
      {(overview?.waiting ?? 0) > 0 && <span>{counted(t, 'web.security.packages.foot.waiting', overview!.waiting)}</span>}
      {(answer.others ?? 0) > 0 && <span data-others={answer.others ?? 0}>{counted(t, 'web.security.packages.foot.others', answer.others!)}</span>}
    </p>
  )
}

/** Each name leads to the list below, where the file and the reason stand. */
function Unread({ of, nameOf, onUnread }: { of: PackageOverview['unread']['named']; nameOf: NameOf; onUnread(): void }) {
  const { t } = useTranslation()
  const names = [...new Map(of.map((one) => [one.repository.id, one])).values()]
  return (
    <>
      {names.slice(0, NAMED).map(({ repository, problem }) => <button key={repository.id} type="button" onClick={onUnread} title={problemWords(t, problem)} className={`${LINK} inline-flex min-h-6 items-center wrap-anywhere`} data-unread-name=""><span dir="auto">{nameOf(repository.fullName)}</span></button>)}
      {(names.length > NAMED || names.length === 0) && <button type="button" onClick={onUnread} className={`${LINK} inline-flex min-h-6 items-center`} data-unread-all="">{t('web.security.packages.foot.allUnread')}</button>}
    </>
  )
}
