/**
 * Who looks after a unit, and who works in it (ORG-3, docs/agents/units.md): the places of the unit itself, and those above and below it that hold
 * here too. A place is changed where it stands.
 */
import { useCallback, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { written } from '@nexgile/agent-spec/signs'
import { STUDIO_UNIT_LIMITS as L, STUDIO_UNIT_PEOPLE, STUDIO_UNIT_RIGHTS, type StudioAccessWho, type StudioUnitDetail, type StudioUnitEntry, type StudioUnitPeople, type StudioUnitRight } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { LoadingRows } from '../../shell/LoadingState'
import { useSession } from '../../shell/session'
import { ShellLink } from '../../shell/ShellLink'
import { Find, useParts } from '../access/AccessPage'
import { aboutWho, nameOfWho, ROLE, sinceWords } from '../access/access-words'
import { afterSent, Avatar, because, NextWhy, WhyField } from '../access/parts'
import { WhoPicker } from '../access/WhoPicker'
import { MoreButton, Problem, SaidHere } from '../changes/parts'
import type { StudioClient } from '../home-store'
import { CARD, SECTION_TITLE } from '../layout'
import { useOnce } from '../once'
import { studioUnitsPath } from '../paths'
import { FIELD, LABEL, useStep } from '../release/parts'
import { unlessSo, untilGone } from '../studio-errors'
import { Refused } from './parts'
import { mayGive, RUNS, UNIT_MEANS, UNIT_RIGHT, unitProblem } from './unit-words'

const REFRESH_MS = 15_000

interface PeopleProps {
  client: StudioClient
  orgId: string
  orgName: string
  orgSlug: string
  detail: StudioUnitDetail
  /** Whether the person looks after the people of the unit. */
  mayChange: boolean
  /** The numbers of the unit, and what the person may do in it, can be others now. */
  onChanged(): void
}

const entriesOf = ({ entries }: StudioUnitPeople): StudioUnitEntry[] => entries

interface RowProps {
  entry: StudioUnitEntry
  detail: StudioUnitDetail
  orgSlug: string
  mayChange: boolean
  isBusy: boolean
  onChange(may: StudioUnitRight): void
  onTake(): void
}

function Row({ entry, detail: { unit }, orgSlug, mayChange, isBusy, onChange, onTake }: RowProps) {
  const { t } = useTranslation()
  const { id, who, may } = entry
  const name = nameOfWho(who)
  const about = aboutWho(t, who)
  const isHere = entry.unit.id === unit.id
  const place = written(entry.unit.name)
  const canChange = mayChange && isHere && mayGive(unit, may)
  const runs = RUNS[may]
  return (
    <li className="grid min-w-0 grid-cols-1 items-start gap-x-4 gap-y-2 px-3 py-3 sm:px-4 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]" data-unit-entry={id} data-may={may} data-of={entry.unit.id}>
      <span className="flex min-w-0 items-start gap-2.5">
        <Avatar name={name} isGroup={who.kind !== 'person'} />
        <span className="min-w-0 pt-0.5 text-label wrap-anywhere"><bdi className="font-semibold">{name}</bdi> {about && <bdi className="text-label-sm text-secondary">{about}</bdi>}</span>
      </span>
      <div className="@container min-w-0">
        <div className="flex min-w-0 flex-col gap-x-4 gap-y-2 @md:flex-row @md:items-start @md:justify-between">
          <div className="min-w-0 pt-0.5 text-label wrap-anywhere">
            <p data-unit-entry-words="">{runs ? t(runs, { name: place }) : t(isHere ? UNIT_RIGHT[may] : 'studio.unit.people.rightIn', { right: t(UNIT_RIGHT[may]), name: place })}</p>
            <p className="text-label-sm text-secondary"><span dir="auto">{sinceWords(t, { how: 'added', at: entry.at, by: entry.by })}</span>{mayChange && !isHere && <> · <ShellLink href={studioUnitsPath(orgSlug, entry.unit.id)} className="font-medium text-accent underline underline-offset-2">{t('studio.unit.people.changeThere', { name: place })}</ShellLink></>}</p>
            {who.kind === 'person' && entry.roleForbids && <p className="text-label-sm text-secondary" data-role-forbids="">{t('studio.unit.people.roleForbids', { role: t(ROLE[who.role]) })}</p>}
          </div>
          {canChange && (
            <span className="flex min-w-0 flex-wrap items-center gap-2 @md:shrink-0 @md:justify-end">
              <select value={may} aria-label={t('studio.access.rightOf', { name })} aria-disabled={isBusy || undefined} onChange={(event) => onChange(event.target.value as StudioUnitRight)} className={`${FIELD} h-8 max-w-full text-label-sm max-md:h-11`} data-unit-right="">
                {STUDIO_UNIT_RIGHTS.filter((right) => mayGive(unit, right)).map((right) => <option key={right} value={right}>{t(UNIT_RIGHT[right])}</option>)}
              </select>
              <SecondaryButton onClick={onTake} aria-disabled={isBusy || undefined} aria-label={t('studio.unit.people.takeOf', { name })} className="h-8 whitespace-nowrap text-label-sm max-md:h-11" data-unit-take="">{t('studio.access.take')}</SecondaryButton>
            </span>
          )}
        </div>
      </div>
    </li>
  )
}

/** `which`: who looks after it, or everybody else with a place in it. */
export function UnitPeopleCard({ which, client, orgId, orgName, orgSlug, detail, mayChange, onChanged }: PeopleProps & { which: 'administrators' | 'others' }) {
  const { t } = useTranslation()
  const id = useId()
  const { unit } = detail
  const self = useSession().session?.user.id ?? null
  const [q, setQ] = useState('')
  const ask = useCallback((query: { q: string; offset: number }) => client.call('studio.units.people', { params: { orgId, unitId: unit.id }, query: { ...query, which } }), [client, orgId, unit.id, which])
  const { value, error, reading, again, more } = useParts('people', ask, entriesOf, q)
  const { busy, error: refused, run } = useStep(() => { void again(); onChanged() }, unitProblem)
  const [isAdding, setIsAdding] = useState(false)
  const [asks, setAsks] = useState<{ entry: StudioUnitEntry; may: StudioUnitRight | null } | null>(null)
  const [said, setSaid] = useState('')
  const [why, setWhy] = useState('')
  const heading = useRef<HTMLHeadingElement>(null)
  // What the other card changes shows here too: both are read when the numbers of the unit are
  usePeriodicRefresh(() => { if (busy === null && !isAdding && asks === null) void again() }, REFRESH_MS)
  const name = written(unit.name)
  const isRunning = which === 'administrators'
  const total = value?.first.total ?? 0
  /** Whoever gives up an own right may be found in the other card then. */
  const isSo = ({ id: entryId, who }: StudioUnitEntry, may: StudioUnitRight | null) => async () => {
    const q = who.kind === 'person' ? who.email : ''
    const read = await Promise.all(STUDIO_UNIT_PEOPLE.map((one) => client.call('studio.units.people', { params: { orgId, unitId: unit.id }, query: { which: one, q } })))
    return (read.flatMap(entriesOf).find((one) => one.id === entryId)?.may ?? null) === may
  }
  const change = async (entry: StudioUnitEntry, may: StudioUnitRight) => {
    const { id: entryId, who, may: was } = entry
    await unlessSo(client.call('studio.units.changePerson', { params: { orgId, unitId: unit.id, entryId }, body: { may, was, ...because(why) } }), isSo(entry, may))
    setWhy(afterSent(why))
    setSaid(t('studio.access.said.changed', { name: nameOfWho(who), right: t(UNIT_RIGHT[may]) }))
    onChanged()
    await again()
  }
  const take = async (entry: StudioUnitEntry) => {
    const { id: entryId, who } = entry
    await unlessSo(untilGone(client.call('studio.units.removePerson', { params: { orgId, unitId: unit.id, entryId }, body: because(why) })), isSo(entry, null))
    setWhy(afterSent(why))
    setSaid(t('studio.unit.people.taken', { name: nameOfWho(who), unit: name }))
    onChanged()
    await again()
  }
  const isSelf = ({ who, may }: StudioUnitEntry) => who.kind === 'person' && who.id === self && RUNS[may] !== undefined
  return (
    <section aria-labelledby={`${id}-title`} className={CARD} data-unit-people={which} data-total={value ? total : undefined}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 id={`${id}-title`} ref={heading} tabIndex={-1} className={SECTION_TITLE}>{t(isRunning ? 'studio.unit.people.administrators' : 'studio.unit.people.others', { name })}</h2>
        {mayChange && <SecondaryButton onClick={() => { setSaid(''); setIsAdding(true) }} aria-label={t(isRunning ? 'studio.unit.people.addAdministrator' : 'studio.unit.people.addOther', { name })} data-unit-add={which}>{t('studio.access.add.button')}</SecondaryButton>}
      </div>
      {mayChange && total > 0 && <NextWhy of={`${id}-title`} value={why} onChange={setWhy} />}
      <Refused error={refused} />
      <SaidHere isResult>{said && refused === null && <p className="text-label-sm" data-unit-people-said="">{said}</p>}</SaidHere>
      {error !== null && <Problem error={error} reading={reading} onRetry={() => void again()} />}
      {!value && error === null && <LoadingRows label={t('studio.unit.people.reading')} />}
      {value && (total > 12 || q !== '') && <Find name={`unit-${which}`} label={t('studio.access.findHere')} asked={q} onSearch={setQ} />}
      {value && total === 0 && <p className="py-1 text-label" data-unit-nobody="">{t(q !== '' ? 'studio.access.foundNone' : isRunning ? 'studio.unit.people.noAdministrator' : 'studio.unit.people.nobody', { name, organisation: written(orgName) })}</p>}
      {value && total > 0 && (
        <ul role="list" className="flex min-w-0 flex-col divide-y divide-border rounded-lg border border-border">
          {value.items.map((entry) => (
            <Row
              key={entry.id} entry={entry} detail={detail} orgSlug={orgSlug} mayChange={mayChange} isBusy={busy !== null}
              onChange={(may) => { if (isSelf(entry)) setAsks({ entry, may }); else void run('change', () => change(entry, may)) }}
              onTake={() => {
                if (isSelf(entry)) return setAsks({ entry, may: null })
                void run('take', async ({ focus }) => {
                  await take(entry)
                  // the button is gone with its row
                  focus(heading.current)
                })
              }}
            />
          ))}
        </ul>
      )}
      {value && value.items.length < total && <MoreButton reading={reading} onMore={more} className="self-center">{t('studio.access.more', { number: formatNumber(total - value.items.length) })}</MoreButton>}
      {isRunning && <p className="text-label-sm text-secondary">{t('studio.unit.people.owners', { name: written(orgName) })}</p>}
      {isAdding && (
        <AddDialog
          client={client} orgId={orgId} detail={detail} first={isRunning ? (mayGive(unit, 'manage') ? 'manage' : 'people') : 'change'} onClose={() => setIsAdding(false)}
          onDone={(who, right) => { setIsAdding(false); setSaid(t('studio.unit.people.added', { name: nameOfWho(who), unit: name, right: t(UNIT_RIGHT[right]) })); onChanged(); void again() }}
        />
      )}
      {asks && (
        <ConfirmDialog
          name="studio-unit-self" danger title={t('studio.unit.people.self.title')} description={t('studio.unit.people.self.text', { name })} confirmLabel={t('studio.unit.people.self.button')} busyLabel={t('studio.access.saving')}
          describe={(caught) => unitProblem(t, caught)} onClose={() => setAsks(null)}
          onConfirm={async () => {
            await (asks.may === null ? take(asks.entry) : change(asks.entry, asks.may))
            setAsks(null)
          }}
        />
      )}
    </section>
  )
}

interface AddProps {
  client: StudioClient
  orgId: string
  detail: StudioUnitDetail
  /** What is chosen at first. */
  first: StudioUnitRight
  onClose(): void
  onDone(who: StudioAccessWho, right: StudioUnitRight): void
}

function AddDialog({ client, orgId, detail: { unit }, first, onClose, onDone }: AddProps) {
  const { t } = useTranslation()
  const id = useId()
  const [chosen, setChosen] = useState<StudioAccessWho | null>(null)
  const [may, setMay] = useState<StudioUnitRight>(first)
  const [isMissing, setIsMissing] = useState(false)
  const [why, setWhy] = useState('')
  const field = useRef<HTMLInputElement>(null)
  const once = useOnce()
  const { busy, error, run } = useStep(undefined, unitProblem)
  const params = { orgId, unitId: unit.id }
  const find = useCallback(async (q: string, signal: AbortSignal) => {
    const { found, more } = await client.call('studio.units.find', { params: { orgId, unitId: unit.id }, query: { q } }, { signal })
    return { found: found.map(({ who, may: has }) => ({ who, there: has === null ? null : t('studio.unit.people.there', { right: t(UNIT_RIGHT[has]) }) })), more }
  }, [client, orgId, unit.id, t])
  return (
    <SettingsDialog
      name="studio-unit-add" title={t('studio.unit.people.add', { name: written(unit.name) })} description={<p>{t('studio.unit.people.addText')}</p>} wide="lg" busy={busy !== null} onClose={onClose}
      onSubmit={() => {
        if (!chosen) {
          setIsMissing(true)
          field.current?.focus()
          return
        }
        const body = { kind: chosen.kind, id: chosen.id, may, ...because(why) }
        void run('add', async () => {
          await once(body, (idempotencyKey) => client.call('studio.units.addPerson', { params, body }, { idempotencyKey }))
          onDone(chosen, may)
        })
      }}
      actions={<><SecondaryButton onClick={onClose} disabled={busy !== null}>{t('common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy !== null} data-unit-add-send="">{t('studio.access.add.button')}</PrimaryButton></>}
    >
      <WhoPicker label={t('studio.access.add.label')} chosen={chosen} field={field} find={find} disabled={busy !== null} problem={isMissing ? t('studio.access.add.missing') : null} onChoose={(who) => { setChosen(who); setIsMissing(false) }} />
      <fieldset className="flex min-w-0 flex-col gap-2" disabled={busy !== null}>
        <legend className={`${LABEL} mb-1.5`}>{t('studio.access.add.may')}</legend>
        {STUDIO_UNIT_RIGHTS.filter((right) => mayGive(unit, right)).map((right) => (
          <label key={right} className="flex min-h-10 min-w-0 cursor-pointer items-start gap-2.5 rounded-lg border border-border px-3 py-2 text-label-sm hover:bg-fill-hover has-checked:border-accent has-checked:bg-fill-selected has-focus-visible:ring-2 has-focus-visible:ring-accent" data-unit-may={right}>
            <input type="radio" name={`${id}-may`} value={right} checked={may === right} onChange={() => setMay(right)} className="mt-0.5 size-4 shrink-0 accent-[var(--accent-solid)] outline-none" />
            <span className="min-w-0 wrap-anywhere"><span className="font-medium">{t(UNIT_RIGHT[right])}</span><span className="block text-secondary">{t(UNIT_MEANS[right])}</span></span>
          </label>
        ))}
      </fieldset>
      <p className="text-label-sm text-secondary">{t('studio.unit.people.ceiling')}</p>
      <WhyField hint={t('studio.access.why.keptHint')} value={why} disabled={busy !== null} onChange={setWhy} />
      <Refused error={error} />
    </SettingsDialog>
  )
}
