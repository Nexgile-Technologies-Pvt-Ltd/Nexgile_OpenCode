/** What the next round has: who talks, about what, how long, where, and the most that it may cost. */
import { useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { lookedFor, written } from '@nexgile/agent-spec/signs'
import { STUDIO_ROUND_LIMITS as L, type StudioRoundPlace } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { ShellLink } from '../../shell/ShellLink'
import { LINK } from '../changes/parts'
import { FIELD, Labelled, saidOf } from '../judges/parts'
import { CARD, SECTION_TITLE, SUMMARY } from '../layout'
import { studioProjectPath, studioRuntimesPath } from '../paths'
import { dollars } from '../runtimes/runtime-words'
import { Refused } from './parts'
import { amountOf, canRun, type Choice, placeKey, placeOfChoice, planOf, type RoundUser, type RoundWish, TURNS } from './rounds'
import { PLAN_PROBLEMS, placeWords, whyNotThere } from './words'

/** With more than these, somebody wants to search. */
const SEARCH_FROM = 20

interface NextRoundProps {
  orgSlug: string
  projectId: string
  users: readonly RoundUser[]
  wishes: readonly RoundWish[]
  choice: Choice
  onChoice(change: Partial<Choice>): void
  places: readonly StudioRoundPlace[]
  eachUsd: string | null
  /** A round of this project is at work. */
  isRunning: boolean
  busy: boolean
  error: unknown
  onStart(place: StudioRoundPlace): void
  /** A new wish or a new user. */
  onNew(): void
}

export function NextRound({ orgSlug, projectId, users, wishes, choice, onChoice, places, eachUsd, isRunning, busy, error, onStart, onNew }: NextRoundProps) {
  const { t } = useTranslation()
  const id = useId()
  const [isChoosing, setChoosing] = useState(false)
  const plan = planOf(choice, eachUsd)
  const place = placeOfChoice(places, choice.place)
  const isWrongAmount = amountOf(choice.usd) === null
  const start = () => { if (place && canRun(place) && plan.problem === null && !isRunning && !busy) onStart(place) }
  const why = place && whyNotThere(place)
  return (
    <section aria-labelledby={`${id}-title`} className={CARD} data-simulate-part="next">
      <h2 id={`${id}-title`} className={SECTION_TITLE}>{t('studio.rounds.next.title')}</h2>
      <form className="flex min-w-0 flex-col gap-3" onSubmit={(event) => { event.preventDefault(); start() }}>
        <div className="grid min-w-0 grid-cols-2 gap-2">
          <button type="button" onClick={() => setChoosing(true)} aria-haspopup="dialog" className={`${FIELD} min-h-9 w-full py-1 text-start hover:bg-fill-hover`} data-choose-who="">
            {t('studio.rounds.next.who', { users: t('studio.rounds.next.users', { count: choice.users.length, number: formatNumber(choice.users.length) }), wishes: t('studio.rounds.next.wishes', { count: choice.wishes.length, number: formatNumber(choice.wishes.length) }) })}
          </button>
          <select aria-label={t('studio.rounds.next.turnsLabel')} value={choice.turns} onChange={(event) => onChoice({ turns: Number(event.target.value) })} className={`${FIELD} select-long-label h-9 w-full truncate`} data-turns="">
            {[...new Set([...TURNS, choice.turns])].sort((a, b) => a - b).map((turns) => <option key={turns} value={turns}>{t('studio.rounds.next.turns', { count: turns, number: formatNumber(turns) })}</option>)}
          </select>
        </div>
        <Labelled id={`${id}-usd`} label={t('studio.rounds.next.most')} problem={isWrongAmount ? t('studio.rounds.next.wrongAmount', { most: formatNumber(L.usd) }) : undefined}>
          <input {...saidOf(`${id}-usd`, null, isWrongAmount ? 'x' : undefined)} type="text" inputMode="decimal" autoComplete="off" value={choice.usd} onChange={(event) => onChoice({ usd: event.target.value })} className={`${FIELD} h-9 w-full`} data-most-usd="" />
        </Labelled>
        {places.length > 1 && (
          <Labelled id={`${id}-place`} label={t('studio.rounds.next.where')}>
            <select id={`${id}-place`} value={place ? placeKey(place) : ''} onChange={(event) => onChoice({ place: event.target.value })} className={`${FIELD} select-long-label h-9 w-full truncate`} data-round-place="">
              {places.map((one) => <option key={placeKey(one)} value={placeKey(one)}>{placeWords(t, one)}</option>)}
            </select>
          </Labelled>
        )}
        <p className="text-label-sm text-secondary" data-plan={plan.conversations}>
          {plan.problem !== null && plan.problem !== 'amount' ? t(PLAN_PROBLEMS[plan.problem], { most: formatNumber(L.conversations) })
          : [
              t('studio.rounds.next.about', { count: plan.conversations, number: formatNumber(plan.conversations) }),
              ...(plan.aboutUsd === null ? [] : [t('studio.rounds.next.aboutUsd', { usd: dollars(plan.aboutUsd) })]),
              ...(isWrongAmount ? [] : [t('studio.rounds.next.stops', { usd: dollars(amountOf(choice.usd)!) })]),
            ].join(' ')}
        </p>
        {wishes.length === 0 && <SecondaryButton onClick={onNew} className="w-fit" data-first-wish="">{t('studio.rounds.next.firstWish')}</SecondaryButton>}
        {places.length === 0 && <p className="text-label-sm" data-no-places="">{t('studio.rounds.next.noPlaces')} <ShellLink href={studioRuntimesPath(orgSlug)} className={LINK}>{t('studio.releases.run.toRuntimes')}</ShellLink></p>}
        {why && <p className="text-label-sm" data-place-problem={why}>{t(why)}</p>}
        <details className="min-w-0">
          <summary className={SUMMARY}>{t('studio.rounds.next.more')}</summary>
          <div className="mt-2 grid min-w-0 grid-cols-2 gap-2">
            <NumberField label={t('studio.rounds.next.atOnce')} value={choice.atOnce} least={1} most={L.atOnce} onChange={(atOnce) => onChoice({ atOnce })} name="at-once" />
            <NumberField label={t('studio.rounds.next.seed')} value={choice.seed} least={0} most={2_147_483_647} onChange={(seed) => onChoice({ seed })} name="seed" />
          </div>
          <p className="mt-2 text-label-sm text-secondary">{t('studio.rounds.next.seedAbout')}</p>
        </details>
        <PrimaryButton type="submit" className="w-fit max-w-full" disabled={busy || isRunning || plan.problem !== null || !place || !canRun(place)} data-start-round="">
          {busy ? t('studio.rounds.next.starting') : t('studio.rounds.next.start', { count: plan.conversations, number: formatNumber(plan.conversations) })}
        </PrimaryButton>
        {isRunning && <p className="text-label-sm text-secondary" data-one-runs="">{t('studio.rounds.next.oneRuns')}</p>}
        <Refused error={error} />
      </form>
      {isChoosing && <Choose orgSlug={orgSlug} projectId={projectId} users={users} wishes={wishes} choice={choice} onClose={() => setChoosing(false)} onDone={(change) => { onChoice(change); setChoosing(false) }} />}
    </section>
  )
}

/** A number that is typed: what is none does not take the place of the one before. */
function NumberField({ label, value, least, most, onChange, name }: { label: string; value: number; least: number; most: number; onChange(value: number): void; name: string }) {
  const { t } = useTranslation()
  const id = useId()
  const [typed, setTyped] = useState(String(value))
  const number = /^\d{1,10}$/.test(typed.trim()) ? Number(typed) : NaN
  const isWrong = !(number >= least && number <= most)
  return (
    <Labelled id={id} label={label} problem={isWrong ? t('studio.rounds.next.wrongNumber', { least: formatNumber(least), most: formatNumber(most) }) : undefined}>
      <input
        {...saidOf(id, null, isWrong ? 'x' : undefined)} type="text" inputMode="numeric" autoComplete="off" value={typed} className={`${FIELD} h-9 w-full`} data-number={name}
        onChange={(event) => {
          setTyped(event.target.value)
          const next = /^\d{1,10}$/.test(event.target.value.trim()) ? Number(event.target.value) : NaN
          if (next >= least && next <= most) onChange(next)
        }}
        onBlur={() => { if (isWrong) setTyped(String(value)) }}
      />
    </Labelled>
  )
}

function Choose({ orgSlug, projectId, users, wishes, choice, onClose, onDone }: Pick<NextRoundProps, 'orgSlug' | 'projectId' | 'users' | 'wishes' | 'choice'> & { onClose(): void; onDone(change: Pick<Choice, 'users' | 'wishes'>): void }) {
  const { t } = useTranslation()
  const [chosen, setChosen] = useState<Pick<Choice, 'users' | 'wishes'>>({ users: choice.users, wishes: choice.wishes })
  const [words, setWords] = useState('')
  const plan = planOf({ ...chosen, usd: '1' }, null)
  const has = ({ title }: { title: string }) => lookedFor(title).includes(lookedFor(words.trim()))
  const [someUsers, someWishes] = [users.filter(has), wishes.filter(has)]
  const flip = (of: 'users' | 'wishes', name: string) => setChosen((now) => ({ ...now, [of]: now[of].includes(name) ? now[of].filter((one) => one !== name) : [...now[of], name] }))
  // in the order of the lists, so that the same choice is the same round
  const done = () => onDone({ users: users.filter(({ name }) => chosen.users.includes(name)).map(({ name }) => name), wishes: wishes.filter(({ id }) => chosen.wishes.includes(id)).map(({ id }) => id) })
  const fileOf = (path: string) => studioProjectPath(orgSlug, projectId, 'code', { file: path })
  return (
    <SettingsDialog
      name="choose-round" wide="lg" scrollBody title={t('studio.rounds.choose.title')} description={<p>{t('studio.rounds.choose.about')}</p>} onClose={onClose}
      onSubmit={() => { if (plan.problem === null) done() }}
      actions={
        <>
          <p role="status" className="me-auto min-w-0 text-label-sm text-secondary" data-choice={plan.conversations}>
            {plan.problem !== null && plan.problem !== 'amount' ? t(PLAN_PROBLEMS[plan.problem], { most: formatNumber(L.conversations) }) : t('studio.rounds.next.about', { count: plan.conversations, number: formatNumber(plan.conversations) })}
          </p>
          <SecondaryButton onClick={onClose}>{t('cloud.common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={plan.problem !== null} data-choice-done="">{t('studio.rounds.choose.done')}</PrimaryButton>
        </>
      }
    >
      {users.length + wishes.length > SEARCH_FROM && (
        <Labelled id="choose-round-find" label={t('studio.rounds.choose.find')}>
          <input id="choose-round-find" type="search" autoComplete="off" value={words} onChange={(event) => setWords(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') event.preventDefault() }} className={`${FIELD} h-9 w-full`} data-find-choice="" />
        </Labelled>
      )}
      <div className="grid min-w-0 gap-5 sm:grid-cols-2">
        <Boxes title={t('studio.rounds.users')} name="users">
          {someUsers.length === 0 && <p className="text-label-sm text-secondary">{t('studio.rounds.choose.nothing')}</p>}
          {someUsers.map(({ name, title, isReady, attacks }) => (
            <Box key={name} name={name} title={written(title)} note={[...(isReady ? [t('studio.rounds.choose.ready')] : []), ...(attacks ? [t('studio.rounds.choose.attacks')] : [])].join(' · ')} isOn={chosen.users.includes(name)} onFlip={() => flip('users', name)} href={isReady ? null : fileOf(`personas/${name}.yaml`)} />
          ))}
        </Boxes>
        <Boxes title={t('studio.rounds.choose.wishes')} name="wishes">
          {wishes.length === 0 && <p className="text-label-sm text-secondary">{t('studio.rounds.next.noWishes')}</p>}
          {wishes.length > 0 && someWishes.length === 0 && <p className="text-label-sm text-secondary">{t('studio.rounds.choose.nothing')}</p>}
          {someWishes.map(({ id, title, refused }) => (
            <Box key={id} name={id} title={written(title)} note={refused ? t('studio.rounds.choose.refused') : ''} isOn={chosen.wishes.includes(id)} onFlip={() => flip('wishes', id)} href={fileOf(`wishes/${id}.yaml`)} />
          ))}
        </Boxes>
      </div>
    </SettingsDialog>
  )
}

function Boxes({ title, name, children }: { title: string; name: string; children: ReactNode }) {
  return (
    <fieldset className="flex min-w-0 flex-col gap-1" data-boxes={name}>
      <legend className="mb-1.5 text-label font-semibold">{title}</legend>
      {children}
    </fieldset>
  )
}

function Box({ name, title, note, isOn, onFlip, href }: { name: string; title: string; note: string; isOn: boolean; onFlip(): void; href: string | null }) {
  const { t } = useTranslation()
  return (
    <div className="flex min-h-9 min-w-0 items-start justify-between gap-2 py-1">
      <label className="flex min-w-0 items-start gap-2">
        <input type="checkbox" className="mt-0.5 size-4 shrink-0" checked={isOn} onChange={onFlip} data-box={name} />
        <span className="flex min-w-0 flex-col">
          <span dir="auto" className="min-w-0 wrap-anywhere">{title}</span>
          {note && <span className="text-label-sm text-secondary">{note}</span>}
        </span>
      </label>
      {href && <ShellLink href={href} className={`${LINK} shrink-0`} aria-label={t('studio.rounds.choose.openFile', { title })}>{t('studio.rounds.choose.open')}</ShellLink>}
    </div>
  )
}
