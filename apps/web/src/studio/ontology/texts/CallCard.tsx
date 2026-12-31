/** One call out of a service, with its texts of now and the proposed ones beside each other (TOL-3): the person takes them over, writes them by hand, or leaves them. */
import { useId, type ReactNode, type Ref } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import type { StudioToolTextsCall } from '@nexgile/platform-client'
import { formatList, formatNumber } from '../../../format'
import { PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { CARD } from '../../layout'
import { LABEL } from '../parts'
import { Marked, Pill, StatePill } from './parts'
import './texts.css'

export interface CallCardProps {
  call: StudioToolTextsCall
  /** Which one of the list it is, from 0. */
  at: number
  total: number
  heading: Ref<HTMLHeadingElement>
  /** Nothing can be pressed: something is on its way. */
  busy: boolean
  /** Null: this person changes nothing. */
  actions: { take(): void; change(): void; leave(leave: boolean): void; ask(): void } | null
  /** The model works on this service now, so it cannot be asked about one call. */
  isRunning: boolean
  onShow(at: number): void
  /** The form, while the person writes. It takes the place of the table and of the buttons. */
  form: ReactNode
  /** What went wrong with the last press. */
  children: ReactNode
}

/** A field as a person names it: `address.zip` for `input.address.zip`, and `id` for `output[].id`. */
export const fieldName = (place: string): string => place.replace(/^(?:input|output)(?:\[\])*\./, '')
/** It stands in the answer of the call, and nobody has to give it. */
export const isOfAnswer = (place: string): boolean => place.startsWith('output')

export function CallCard({ call, at, total, heading, busy, actions, isRunning, onShow, form, children }: CallCardProps) {
  const { t } = useTranslation()
  const id = useId()
  const { kind, place, proposal, state } = call
  return (
    <section aria-labelledby={id} className={CARD} data-texts-call={`${kind}/${call.id}`} data-texts-revision={call.revision}>
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-3 gap-y-2">
        <h3 id={id} ref={heading} tabIndex={-1} className="min-w-0 font-mono text-label font-semibold outline-none wrap-anywhere"><bdi dir="ltr">{place}</bdi></h3>
        <span className="flex flex-wrap gap-1.5"><StatePill state={state} /><Pill tone={kind === 'read' ? 'good' : 'weak'}>{t(`studio.map.texts.kind.${kind}`)}</Pill></span>
      </div>
      {form ?? <Compared call={call} labelledBy={id} />}
      {form === null && <Said call={call} />}
      {children}
      {form === null && (
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {actions && state === 'open' && <SecondaryButton disabled={busy} onClick={() => actions.leave(true)} data-texts-leave="">{t('studio.map.texts.leave')}</SecondaryButton>}
          {actions && state === 'left' && <SecondaryButton disabled={busy} onClick={() => actions.leave(false)} data-texts-open="">{t('studio.map.texts.openAgain')}</SecondaryButton>}
          {actions && <SecondaryButton disabled={busy} onClick={actions.change} data-texts-change="">{t('studio.map.texts.change')}</SecondaryButton>}
          {actions && state === 'open' && proposal && <PrimaryButton disabled={busy} onClick={actions.take} data-texts-take="">{t('studio.map.texts.take')}</PrimaryButton>}
          {actions && state !== 'open' && state !== 'left' && !isRunning && <SecondaryButton disabled={busy} onClick={actions.ask} data-texts-ask="">{t('studio.map.texts.askOne')}</SecondaryButton>}
          <span className="ms-auto flex items-center gap-1 text-label-sm text-secondary">
            {total > 1 && <Step label={t('studio.map.texts.before')} disabled={at === 0} onClick={() => onShow(at - 1)} name="before"><ChevronLeft aria-hidden="true" className="size-4 rtl:-scale-x-100" /></Step>}
            <span data-texts-place="">{t('studio.map.texts.place', { at: formatNumber(at + 1), total: formatNumber(total) })}</span>
            {total > 1 && <Step label={t('studio.map.texts.next')} disabled={at >= total - 1} onClick={() => onShow(at + 1)} name="next"><ChevronRight aria-hidden="true" className="size-4 rtl:-scale-x-100" /></Step>}
          </span>
        </div>
      )}
    </section>
  )
}

function Step({ label, disabled, onClick, name, children }: { label: string; disabled: boolean; onClick(): void; name: string; children: ReactNode }) {
  return (
    <button
      type="button" aria-label={label} aria-disabled={disabled || undefined} onClick={() => { if (!disabled) onClick() }} data-texts-step={name}
      className="grid size-8 place-items-center rounded-lg border border-border bg-background text-foreground outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-accent aria-disabled:cursor-default aria-disabled:text-disabled"
    >
      {children}
    </button>
  )
}

function Compared({ call, labelledBy }: { call: StudioToolTextsCall; labelledBy: string }) {
  const { t } = useTranslation()
  const { now, proposal, mine, fields } = call
  const before = t(mine.length > 0 || call.state === 'taken' ? 'studio.map.texts.now' : 'studio.map.texts.inFile')
  const nothing = <span className="text-secondary">{t('studio.map.texts.nothing')}</span>
  const quoted = (text: string | undefined) => (text ? <span><bdi>{t('studio.map.texts.quoted', { text })}</bdi></span> : nothing)
  /** What stands in the third column of a text: the proposed one, or why there is none. */
  const other = (place: string, text: string | undefined, words: readonly string[] = []): ReactNode => {
    if (!proposal) return null
    if (mine.includes(place)) return <span className="text-secondary" data-texts-mine={place}>{t('studio.map.texts.staysWritten')}</span>
    if (proposal.unclear.includes(place)) return <span data-texts-unclear={place}><Pill tone="weak">{t('studio.map.texts.unclear.title')}</Pill> {t('studio.map.texts.unclear.says')}</span>
    if (!proposal.changed.includes(place)) return <span className="text-secondary">{t('studio.map.texts.stays')}</span>
    return text ? <Marked text={text} words={words} /> : nothing
  }
  const rows: { key: string; label: ReactNode; now: ReactNode; next: ReactNode }[] = [
    {
      key: 'title', label: t('studio.map.texts.name'),
      now: <><bdi className="block">{now.name}</bdi>{now.title && now.title !== now.name && <span className="block text-label-sm text-secondary"><bdi>{t('studio.map.texts.quoted', { text: now.title })}</bdi></span>}</>,
      next: proposal && (
        <>
          <strong className="block font-semibold" data-texts-name=""><bdi>{proposal.name}</bdi></strong>
          {mine.includes('title') || proposal.changed.includes('title') ? <span className="block text-label-sm text-secondary">{other('title', proposal.title)}</span> : null}
          {proposal.nameStays === 'in_use' && <span className="block text-label-sm text-secondary" data-texts-name-stays="">{t('studio.map.texts.nameStays')}</span>}
        </>
      ),
    },
    { key: 'when', label: t('studio.map.texts.when'), now: quoted(now.when), next: other('when', proposal?.when) },
    { key: 'whenNot', label: t('studio.map.texts.whenNot'), now: quoted(now.whenNot), next: other('whenNot', proposal?.whenNot, proposal?.instead ? [proposal.instead] : []) },
    ...fields.map(({ place, needed }) => {
      const textIn = (texts: { fields: readonly { place: string; text: string }[] } | null) => texts?.fields.find((field) => field.place === place)?.text
      return {
        key: place,
        label: <FieldLabel place={place} needed={needed} />,
        now: quoted(textIn(now)), next: other(place, textIn(proposal), proposal?.examples.filter((one) => one.place === place).map(({ example }) => example)),
      }
    }),
    { key: 'words', label: t('studio.map.texts.words'), now: now.words.length > 0 ? <bdi>{now.words.join(', ')}</bdi> : nothing, next: other('words', proposal?.words.join(', ')) },
  ]
  return (
    <table aria-labelledby={labelledBy} className="tool-texts" data-texts-rows={rows.length}>
      <thead>
        <tr><td />{[before, ...(proposal ? [t('studio.map.texts.proposed')] : [])].map((name) => <th key={name} scope="col">{name}</th>)}</tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.key} data-texts-row={row.key}>
            <th scope="row">{row.label}</th>
            <td><span aria-hidden="true" className="side-name">{before}</span>{row.now}</td>
            {proposal && <td><span aria-hidden="true" className="side-name">{t('studio.map.texts.proposed')}</span>{row.next}</td>}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

/** `qty` with "in lines" below it: the whole way to a field is too long for the first column. */
function FieldLabel({ place, needed }: { place: string; needed: boolean }) {
  const { t } = useTranslation()
  const parts = fieldName(place).replaceAll('[]', '').split('.')
  const name = parts.pop()!
  const about = [...(parts.length > 0 ? [t('studio.map.texts.partOf', { name: parts.join('.') })] : []), ...(needed ? [t('studio.map.texts.needed')] : []), ...(isOfAnswer(place) ? [t('studio.map.texts.ofAnswer')] : [])]
  return (
    <>
      <bdi dir="ltr" className={`font-mono ${name.length > 24 ? '' : '[overflow-wrap:break-word]'}`}>{name}</bdi>
      {about.map((words) => <span key={words} className="block text-label-sm text-secondary">{words}</span>)}
    </>
  )
}

/** Below the table: why the texts are weak, what the proposal was concluded from, and what a program took out of it. */
function Said({ call }: { call: StudioToolTextsCall }) {
  const { t } = useTranslation()
  const { proposal, weak, promises, state } = call
  const names = (place: string): string => (['title', 'when', 'whenNot', 'words'].includes(place) ? t(`studio.map.texts.${place === 'title' ? 'name' : place}`) : fieldName(place))
  const lines: { key: string; words: ReactNode }[] = [
    ...(promises ? [{ key: 'promises', words: <><Pill tone="bad">{t('studio.map.texts.look.promises')}</Pill> {t(`studio.map.texts.look.promise.${promises.does}`, { name: (proposal ?? call.now).name, word: promises.word })}</> }] : []),
    ...(!proposal && weak.length > 0 ? [{ key: 'weak', words: <><span className={LABEL}>{t('studio.map.texts.weak.because')}</span> {formatList(weak.map((why) => t(`studio.map.texts.weak.${why}`)))}</> }] : []),
    ...(state === 'none' ? [{ key: 'none', words: t('studio.map.texts.none') }] : []),
    ...(state === 'waiting' ? [{ key: 'waiting', words: t('studio.map.texts.waits') }] : []),
    ...(proposal && proposal.from.length > 0 ? [{ key: 'from', words: <><span className={LABEL}>{t('studio.map.texts.from.title')}</span> {formatList(proposal.from.map((one) => t(`studio.map.texts.from.${one}`)))}</> }] : []),
    ...(proposal?.thrown ?? []).map(({ place, why }, index) => ({ key: `thrown ${index}`, words: <><Pill tone="bad">{t('studio.map.texts.thrown.title')}</Pill> <bdi>{names(place)}</bdi>: {t(`studio.map.texts.thrown.${why}`)}</> })),
    ...(call.isApproved && proposal ? [{ key: 'approved', words: t('studio.map.texts.approvedAgain') }] : []),
  ]
  return lines.length === 0 ? null : <ul role="list" className="flex min-w-0 flex-col gap-1.5 text-label-sm text-secondary">{lines.map(({ key, words }) => <li key={key} className="min-w-0 wrap-anywhere" data-texts-said={key.split(' ')[0]}>{words}</li>)}</ul>
}
