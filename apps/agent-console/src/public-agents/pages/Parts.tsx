/** How it goes today for one agent with which people without an account talk, which walls stand around it, and what it may use. */
import { useId, type ReactNode } from 'react'
import type { TextKey } from '../../i18n/index.ts'
import { Bar } from '../../budgets/pages/Bar.tsx'
import { useTexts } from '../../state/console.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Pill } from '../../ui/Pill.tsx'
import { costWords, type OpenedAgent, refusedWords, shortSite } from '../words.ts'

export const StatePill = ({ agent: { state } }: { agent: OpenedAgent }) => <Pill tone={state === 'open' ? 'good' : 'none'}>{useTexts().t(`public.state.${state}`)}</Pill>

/** Where it stands. The sign says for the eye what the words behind it say for the ear. */
/** `hasA2a`: programs of others can come here at all, so it is worth a word that they may not. */
export function Doors({ agent: { byWindow, byLink, byA2a, sites, state }, hasA2a }: { agent: OpenedAgent; hasA2a: boolean }) {
  const { t } = useTexts()
  const doors: Array<[isOn: boolean, words: string]> = [
    [byWindow, byWindow ? t('public.door.window.on', { count: sites.length, site: visible(shortSite(sites[0] ?? '')) }) : t('public.door.window')],
    [byLink, t('public.door.page')],
    ...(hasA2a || byA2a ? [[byA2a, t('public.door.a2a')] as [boolean, string]] : []),
  ]
  if (state === 'closed') return null
  return (
    <ul aria-label={t('public.where')} className="flex flex-wrap gap-2">
      {doors.map(([isOn, words]) => (
        <li key={words} className="min-w-0">
          {isOn ? (
            <Pill tone="good">
              {words} <span aria-hidden>✓</span>
            </Pill>
          ) : (
            <span className="inline-block max-w-full rounded-2xl border px-2.5 py-0.5 text-label text-secondary">
              {words}
              <span className="sr-only">{t('public.door.off')}</span>
            </span>
          )}
        </li>
      ))}
    </ul>
  )
}

/** Why nobody can talk with it, or not as it is meant, with what helps. */
export function Troubles({ agent: { troubles, state, atOnce } }: { agent: OpenedAgent }) {
  const { t } = useTexts()
  if (state === 'closed' || troubles.length === 0) return null
  return (
    <Notice kind={troubles.some((one) => HOLDS.has(one)) ? 'bad' : 'info'}>
      <ul className="space-y-1">
        {troubles.map((one) => (
          <li key={one}>{t(`public.trouble.${one}` satisfies TextKey, one === 'few_at_once' ? { count: atOnce ?? 0 } : {})}</li>
        ))}
      </ul>
    </Notice>
  )
}
/** With one of these nobody gets an answer. */
const HOLDS: ReadonlySet<OpenedAgent['troubles'][number]> = new Set(['gone', 'not_public', 'release_revoked', 'stopped', 'no_harm_check'])

const Heading = ({ id, level: Level, children }: { id: string; level: 'h2' | 'h3'; children: ReactNode }) => (
  <Level id={id} className="mb-1.5 text-label font-semibold">
    {children}
  </Level>
)
interface PartProps {
  agent: OpenedAgent
  level: 'h2' | 'h3'
  /** The id of the name of the agent, where several stand on the page. */
  of?: string
}
const namedBy = (id: string, of: string | undefined): string => (of === undefined ? id : `${id} ${of}`)

export function Today({ agent: { today, dayUsd, release }, level, of }: PartProps) {
  const texts = useTexts()
  const { t, language } = texts
  const id = useId()
  const number = (value: number): string => new Intl.NumberFormat(language).format(value)
  const handed = today.counts.handed_over?.count ?? 0
  const rows: Array<[string, ReactNode]> = [
    [t('public.today.talks'), today.unanswered === 0 ? number(today.talks) : t('public.today.talks.of', { talks: number(today.talks), none: number(today.unanswered) })],
    [
      t('public.today.cost'),
      <>
        {costWords(texts, today.usd, dayUsd)}
        <Bar part={{ used: today.usd, held: '0', limit: dayUsd, isFull: Number(today.usd) >= Number(dayUsd) }} />
      </>,
    ],
    [t('public.today.refused'), refusedWords(texts, today.counts) ?? t('public.today.refused.none')],
    ...(release?.handOver ? [[t('public.today.handed'), t('public.today.handed.of', { count: handed, workflow: visible(release.handOver.title) })] as [string, ReactNode]] : []),
  ]
  return (
    <section aria-labelledby={namedBy(id, of)}>
      <Heading id={id} level={level}>
        {t('public.today')}
      </Heading>
      <dl className="divide-y divide-subtle border-y border-subtle text-label">
        {rows.map(([name, value]) => (
          <div key={name} className="grid grid-cols-[minmax(6rem,1fr)_minmax(0,3fr)] gap-3 py-2">
            <dt className="text-secondary">{name}</dt>
            <dd className="min-w-0 space-y-1 wrap-anywhere">{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  )
}

export function Walls({ agent, level, of }: PartProps) {
  const texts = useTexts()
  const { t, language } = texts
  const id = useId()
  const number = (value: number): string => new Intl.NumberFormat(language).format(value)
  const amount = new Intl.NumberFormat(language === 'en' ? 'en-GB' : 'de-DE', { maximumFractionDigits: 2 }).format(Number(agent.dayUsd))
  const walls = [
    t('public.wall.visitor', { count: agent.perVisitor }), t('public.wall.network', { messages: number(agent.perNetwork) }), ...(agent.forAll === null ? [] : [t('public.wall.all', { messages: number(agent.forAll) })]),
    t('public.wall.money', { amount }), t('public.wall.content'), t('public.wall.kept', { count: agent.kept }),
  ]
  return (
    <section aria-labelledby={namedBy(id, of)}>
      <Heading id={id} level={level}>
        {t('public.walls')}
      </Heading>
      <ul className="flex flex-wrap gap-2">
        {walls.map((one) => (
          <li key={one} className="min-w-0">
            <Pill>{one}</Pill>
          </li>
        ))}
      </ul>
    </section>
  )
}

const TONES = { everybody: 'good', email: 'info', number: 'info' } as const
export function MayUse({ agent: { release }, level, of }: PartProps) {
  const { t } = useTexts()
  const id = useId()
  if (!release) return null
  return (
    <section aria-labelledby={namedBy(id, of)}>
      <Heading id={id} level={level}>
        {t('public.uses')}
      </Heading>
      <ul className="divide-y divide-subtle border-y border-subtle text-label">
        {release.tools.map(({ use, title, proof }) => (
          <li key={use} className="grid grid-cols-2 items-baseline gap-3 py-2">
            <span className="min-w-0 wrap-anywhere">{visible(title)}</span>
            <span className="min-w-0">
              <Pill tone={TONES[proof ?? 'everybody']}>{t(`public.uses.${proof ?? 'everybody'}`)}</Pill>
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}
