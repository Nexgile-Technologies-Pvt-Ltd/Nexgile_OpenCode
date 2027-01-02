/** How much an entry of the memory counts today: beside others in a table, with the reason for it below one, and the dialog in which an operator says something else. */
import { useState } from 'react'
import { useTexts } from '../../state/console.tsx'
import { FIELD } from '../../ui/field.ts'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { FADING, IMPORTANCE, numberOf, type Weight as WeightNow, weightText, whyText } from '../weight.ts'
import { kindText } from '../words.ts'
import { NotDone } from './entry.tsx'

export function WeightCell({ weight }: { weight: WeightNow }) {
  const texts = useTexts()
  return (
    <span className="inline-flex flex-wrap items-baseline gap-x-2">
      <span className="font-semibold tabular-nums">{numberOf(texts.language, weight.today)}</span>{' '}
      <span className="text-secondary">{weightText(texts, weight)}</span>
    </span>
  )
}

/** `of`: the id of the heading of the entry. */
export function WeightLines({ weight, isSaid, timeZone, of }: { weight: WeightNow; isSaid: boolean; timeZone: string; of: string }) {
  const texts = useTexts()
  return (
    <details className="mt-1 text-label">
      <summary aria-describedby={of} className="cursor-pointer underline-offset-2 hover:underline">
        {texts.t('memories.weight.today')} <WeightCell weight={weight} />
      </summary>
      <ul className="mt-1 list-disc space-y-0.5 ps-5 text-secondary">
        {whyText(texts, weight, { isSaid, timeZone }).map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </details>
  )
}

/** What an entry is, how important it is, and how fast it fades. Null: as the area says it. */
export interface Said {
  kind: string | null
  importance: WeightNow['set']['importance']
  fades: WeightNow['set']['fades']
}
const isSame = (one: Said, other: Said): boolean => one.kind === other.kind && one.importance === other.importance && one.fades === other.fades

export interface SetKindProps {
  /** The id of the heading of the entry. */
  of: string
  /** `3.2`, as the card names it. */
  entry: string
  version: number
  now: Said
  /** What an entry of this area can be, for this person. */
  kinds: readonly string[]
  send(body: { version: number; seen: Said } & Partial<Said>): Promise<unknown>
  at: number | null
  refresh(): void
}

export function SetKind({ of, entry, version, now, kinds, send, at, refresh }: SetKindProps) {
  const texts = useTexts()
  const { t } = texts
  /** What the person had before them when they opened it, and what they choose. */
  const [seen, setSeen] = useState({ version, ...now })
  const [to, setTo] = useState(now)
  const [sent, setSent] = useState<Said | null>(null)
  const area = t('memories.weight.asArea')
  // one that the area does not have any more is still what the entry is
  const offered = [...new Set([...kinds, ...(seen.kind === null ? [] : [seen.kind])])]
  return (
    <ReasonDialog
      label={t('memories.set')}
      of={of}
      title={t('memories.set.title', { entry })}
      confirm={t('memory.correct.now')}
      confirmLook="main"
      reasonLabel={null}
      isForm
      onOpen={() => {
        setSeen({ version, ...now })
        setTo(now)
        setSent(null)
      }}
      send={(): Promise<unknown> => {
        const { version: of, ...was } = seen
        setSent(to)
        if (isSame(was, to)) return Promise.resolve()
        return send({ version: of, seen: was, ...(to.kind !== was.kind && { kind: to.kind }), ...(to.importance !== was.importance && { importance: to.importance }), ...(to.fades !== was.fades && { fades: to.fades }) })
      }}
      failed={(failure) => <NotDone failure={failure} />}
      refresh={refresh}
      at={at}
      hasArrived={() => sent !== null && isSame(sent, now)}
      said={() => t('memories.set.done')}
      onDone={refresh}
    >
      <p className="text-label">{t('memories.set.more')}</p>
      <label className="block text-label">
        <span className="mb-1 block font-medium">{t('memories.list.kind')}</span>
        <select value={to.kind ?? ''} onChange={({ target }) => setTo({ ...to, kind: target.value === '' ? null : target.value })} className={FIELD}>
          <option value="">{t('memories.kinds.none')}</option>
          {offered.map((kind) => (
            <option key={kind} value={kind}>
              {kindText(texts, kind)}
            </option>
          ))}
        </select>
      </label>
      <label className="block text-label">
        <span className="mb-1 block font-medium">{t('memories.set.importance')}</span>
        <select value={to.importance ?? ''} onChange={({ target }) => setTo({ ...to, importance: target.value === '' ? null : (target.value as (typeof IMPORTANCE)[number]) })} className={FIELD}>
          <option value="">{area}</option>
          {IMPORTANCE.map((one) => (
            <option key={one} value={one}>
              {t(`memories.set.importance.${one}`)}
            </option>
          ))}
        </select>
      </label>
      <label className="block text-label">
        <span className="mb-1 block font-medium">{t('memories.set.fades')}</span>
        <select value={to.fades ?? ''} onChange={({ target }) => setTo({ ...to, fades: target.value === '' ? null : (target.value as (typeof FADING)[number]) })} className={FIELD}>
          <option value="">{area}</option>
          {FADING.map((one) => (
            <option key={one} value={one}>
              {t(`memories.set.fades.${one}`)}
            </option>
          ))}
        </select>
      </label>
    </ReasonDialog>
  )
}
