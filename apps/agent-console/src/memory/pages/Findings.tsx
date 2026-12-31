/** What the nightly look has found of one kind: both entries of a pair beside each other, or one by itself, and what an operator does about it with one press. */
import { useId, useState } from 'react'
import { ApiError } from '../../api/client.ts'
import type { TextKey } from '../../i18n/index.ts'
import { LongText } from '../../inbox/pages/Values.tsx'
import { areaPath } from '../../state/address.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { Lost } from '../../state/lost.ts'
import { Button, type Look } from '../../ui/Button.tsx'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { Link } from '../../ui/Link.tsx'
import { NoAnswer } from '../../ui/NoAnswer.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { Pill } from '../../ui/Pill.tsx'
import { dateIn, momentIn } from '../../ui/time.ts'
import type { Finding } from '../findings.ts'
import { aboutText, kindText } from '../words.ts'
import { useAnsweredLines } from './answered-lines.ts'
import { From } from './Entries.tsx'
import { WeightCell } from './Weight.tsx'

type Entry = Finding['entries'][number]
type Key = Pick<Entry, 'memory' | 'number'>
type Does = 'join' | 'choose' | 'delete' | 'keep'

/** Somebody else has answered it, or one of its entries is another one by now. */
const isOvertaken = (why: ApiError | Lost): boolean => why instanceof ApiError && why.reason === 'gone'
const isSame = (one: Key, other: Key): boolean => one.memory === other.memory && one.number === other.number

export interface FindingListProps {
  area: string
  timeZone: string
  findings: readonly Finding[]
  mayRepair: boolean
  /** When the page heard last. */
  at: number | null
  refresh(): Promise<unknown>
}

export function FindingList({ area, timeZone, findings, mayRepair, at, refresh }: FindingListProps) {
  const { t } = useTexts()
  const { client } = useConsole()
  const lines = useAnsweredLines<Does>({ at, refresh, isOvertaken, isThere: (id) => findings.some((one) => one.id === id), say: (ended) => t(`memoryRepair.done.${ended}`) })
  return (
    <div ref={lines.top} tabIndex={-1}>
      <div role="alert" className="mb-3 empty:hidden">
        {lines.isOvertaken && <Notice>{t('memoryRepair.done.overtaken')}</Notice>}
      </div>
      <ul ref={lines.list} className="space-y-4">
        {findings.map((finding, place) => {
          const why = lines.failureOf(finding.id)
          return (
            <OneFinding
              key={finding.id} area={area} timeZone={timeZone} finding={finding} mayRepair={mayRepair} isBusy={lines.isBusy}
              answer={(does, stays) => void lines.answer({ id: finding.id, place }, does, () => client('memory.repair', { params: { area, finding: finding.id }, body: { does, ...(stays && { stays: { memory: stays.memory, number: stays.number } }) } }))}
              failure={why && <NotRepaired why={why} at={at} />}
            />
          )
        })}
      </ul>
    </div>
  )
}

function NotRepaired({ why, at }: { why: ApiError | Lost; at: number | null }) {
  const { t } = useTexts()
  if (why instanceof Lost) return <NoAnswer text="documents.unsure" at={at} lost={why} />
  return why.reason === 'held' ? <Notice kind="bad">{t('memories.refused.held')}</Notice> : <ErrorWords error={why} />
}

interface OneFindingProps extends Pick<FindingListProps, 'area' | 'timeZone' | 'mayRepair'> {
  finding: Finding
  isBusy: boolean
  answer(does: Does, stays?: Key): void
  failure: React.ReactNode
}

function OneFinding({ area, timeZone, finding, mayRepair, isBusy, answer, failure }: OneFindingProps) {
  const { t, language } = useTexts()
  const id = useId()
  const { what, entries, byModel, foundAt } = finding
  /** What the person has chosen. Until then the Runtime proposes one. */
  const [chosen, setChosen] = useState<Key | null>(null)
  const isPair = entries.length === 2
  const [only] = entries
  const otherOf = (one: Entry): Entry => entries.find((entry) => !isSame(entry, one))!
  const stays = entries.find((one) => chosen !== null && isSame(one, chosen) && !otherOf(one).isHeld) ?? entries.find((one) => finding.stays !== null && isSame(one, finding.stays))
  const button = (label: TextKey, does: Does, by: string, { look = 'usual', keep }: { look?: Look; keep?: Key } = {}) => (
    <Button look={look} disabled={isBusy} aria-describedby={by} onClick={() => answer(does, keep)}>
      {t(label)}
    </Button>
  )
  const found = t('memoryRepair.found', { at: momentIn(language, Date.parse(foundAt), timeZone) })
  return (
    <li tabIndex={-1} aria-labelledby={isPair ? `${id}-what` : `${id}-0`} data-finding={finding.id} className="rounded-lg border bg-paper px-4 py-3">
      {isPair && (
        <p id={`${id}-what`} className="mb-3 text-label font-medium">
          {t(what === 'same' ? 'memoryRepair.pair.same' : 'memoryRepair.pair.against')}
        </p>
      )}
      <div className={isPair ? 'grid gap-3 md:grid-cols-2' : ''} {...(isPair && what === 'same' && mayRepair && { role: 'radiogroup', 'aria-label': t('memoryRepair.whichStays') })}>
        {entries.map((entry, at) => (
          <div key={`${entry.memory} ${entry.number}`} className={isPair ? `flex min-w-0 flex-col rounded-lg border px-3 py-2 ${stays && isSame(stays, entry) ? 'border-accent' : ''}` : ''}>
            <OneEntry id={`${id}-${at}`} area={area} timeZone={timeZone} entry={entry} />
            {isPair && mayRepair && (
              <div className="mt-auto pt-2">
                {otherOf(entry).isHeld ? (
                  <p className="text-label text-secondary">{t('memoryRepair.otherHeld')}</p>
                ) : what === 'same' ? (
                  <label className="inline-flex min-h-9 items-center gap-2 text-label pointer-coarse:min-h-11">
                    <input type="radio" name={`${id}-stays`} checked={stays !== undefined && isSame(stays, entry)} aria-describedby={`${id}-${at}`} onChange={() => setChosen(entry)} />
                    {t('memoryRepair.thisStays')}
                  </label>
                ) : (
                  button('memoryRepair.thisIsRight', 'choose', `${id}-${at}`, { keep: entry })
                )}
              </div>
            )}
          </div>
        ))}
      </div>
      {mayRepair && (
        <div className="mt-3 flex flex-wrap gap-3">
          {what === 'same' && stays && button('memoryRepair.join', 'join', `${id}-what`, { look: 'main', keep: stays })}
          {!isPair && !only!.isHeld && button('memoryRepair.delete', 'delete', `${id}-0`, { look: 'main' })}
          {button(isPair ? 'memoryRepair.keepBoth' : 'memoryRepair.keep', 'keep', isPair ? `${id}-what` : `${id}-0`)}
        </div>
      )}
      <p className="mt-2 text-label text-secondary">
        {found} {isPair && t(byModel ? 'memoryRepair.byModel' : 'memoryRepair.byWords')}
      </p>
      <div role="alert" className="mt-3 empty:hidden">
        {failure}
      </div>
    </li>
  )
}

function OneEntry({ id, area, timeZone, entry }: { id: string; area: string; timeZone: string; entry: Entry }) {
  const texts = useTexts()
  const { t, language } = texts
  const { kind, isHeld, usedAt, weight } = entry
  return (
    <>
      <div id={id} className="font-medium">
        <LongText text={entry.text} label={t('memory.text')} />
      </div>
      <p className="mt-1 text-label break-words text-secondary">
        <Link to={areaPath(area, 'memory', entry.memory)} className="underline underline-offset-2">
          <bdi>{aboutText(texts, entry.about, entry.agent === '')}</bdi>
        </Link>{' '}
        · <From area={area} entry={entry} timeZone={timeZone} /> · {usedAt === null ? t('memoryRepair.neverRead') : t('memories.unused.last', { at: dateIn(language, Date.parse(usedAt), timeZone) })}
      </p>
      {(kind !== null || isHeld || weight !== null) && (
        <p className="mt-2 flex flex-wrap items-center gap-2 text-label">
          {kind !== null && <Pill tone="good">{kindText(texts, kind)}</Pill>}
          {isHeld && <Pill tone="info">{t('memories.held')}</Pill>}
          {weight !== null && <WeightCell weight={weight} />}
        </p>
      )}
    </>
  )
}
