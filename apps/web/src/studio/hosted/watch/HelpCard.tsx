/** "Help from us" (RDY-8, docs/agents/hosted-runtime.md#support): nobody of Nexgile looks inside, until an Owner gives one person a key for some hours, and an administrator says yes in the Runtime. */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Email, STUDIO_HOSTED_WATCH as W, type StudioHostedDoor, type StudioHostedWatch } from '@nexgile/platform-client'
import { formatDateTime } from '../../../format'
import { DangerButton, PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { ConfirmDialog } from '../../../settings/components/ConfirmDialog'
import { Choice, TextArea, useLine } from '../../../settings/components/form-fields'
import { SettingsDialog } from '../../../settings/components/SettingsDialog'
import type { FieldProblems } from '../../../settings/components/use-checked-form'
import { ShellLink } from '../../../shell/ShellLink'
import { LINK, SaidHere } from '../../changes/parts'
import type { StudioClient } from '../../home-store'
import { CARD, SECTION_TITLE } from '../../layout'
import { useOnce } from '../../once'
import { studioHostedStatePath } from '../../paths'
import { FIELD } from '../../release/parts'
import { Refused, useHostedForm } from '../real/form'
import { seesOf, watchProblem } from './words'

export interface HelpCardProps {
  client: StudioClient
  orgId: string
  orgSlug: string
  watch: StudioHostedWatch
  /** An Owner, while the Runtime is there. */
  mayGive: boolean
  /** Its address, where an administrator says yes. */
  address: string | null
  onWatch(watch: StudioHostedWatch): void
}
const COLUMNS = ['studio.hosted.help.column.who', 'studio.hosted.help.column.sees', 'studio.hosted.help.column.until'] as const
type Open = { what: 'give' } | { what: 'end'; door: StudioHostedDoor } | null

const untilOf = (t: (key: string, values?: Record<string, string | number>) => string, { state, until, hours }: StudioHostedDoor): string =>
  state === 'open' && until ? formatDateTime(until) : t('studio.hosted.help.waits', { count: hours })

export function HelpCard({ client, orgId, orgSlug, watch, mayGive, address, onWatch }: HelpCardProps) {
  const { t } = useTranslation()
  const id = useId()
  const [open, setOpen] = useState<Open>(null)
  const { doors, areas, hasSupport } = watch
  const names = new Map(areas.map(({ id: area, name }) => [area, name]))
  const close = () => setOpen(null)
  const [only] = doors
  return (
    <section aria-labelledby={id} className={`${CARD} text-label`} data-hosted-help={doors.length}>
      <h2 id={id} className={SECTION_TITLE}>{t('studio.hosted.help.title')}</h2>
      <p>{t(hasSupport || doors.length > 0 ? 'studio.hosted.help.about' : 'studio.hosted.help.nobody')}</p>
      <SaidHere>
        {doors.length > 0 && (
          <table className="w-full min-w-0 table-fixed border-collapse text-start text-label-sm">
            <caption className="sr-only">{t('studio.hosted.help.table')}</caption>
            <thead>
              <tr className="border-b border-border text-secondary">
                {COLUMNS.map((column) => <th key={column} scope="col" className="py-1.5 pe-3 text-start font-medium">{t(column)}</th>)}
              </tr>
            </thead>
            <tbody>
              {doors.map((door) => (
                <tr key={door.id} className="border-b border-border align-top last:border-b-0" data-hosted-door={door.id} data-door-state={door.state}>
                  <th scope="row" className="py-2 pe-3 wrap-anywhere text-start font-normal"><span dir="auto" className="block font-medium">{door.person.name}</span><span dir="auto" className="block text-secondary">{door.reason}</span></th>
                  <td dir="auto" className="py-2 pe-3 wrap-anywhere">{seesOf(t, door, names)}</td>
                  <td className="py-2 wrap-anywhere">
                    {untilOf(t, door)}
                    {mayGive && doors.length > 1 && (
                      <SecondaryButton onClick={() => setOpen({ what: 'end', door })} className="mt-1 min-h-8 !px-2.5 !text-label-sm max-sm:min-h-10" data-hosted-action="endHelp">{t('studio.hosted.help.endShort')}<span className="sr-only">: {door.person.name}</span></SecondaryButton>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </SaidHere>
      {doors.some(({ state }) => state === 'asked') && address && (
        <p className="text-label-sm text-secondary" data-hosted-waits-for-yes="">{t('studio.hosted.help.sayYes')} <a href={address} target="_blank" rel="noopener" className={LINK}>{t('studio.hosted.open')}<span className="sr-only"> {t('studio.trial.newTab')}</span></a></p>
      )}
      {mayGive && (hasSupport || doors.length > 0) && (
        <div role="group" aria-label={t('studio.hosted.help.title')} className="flex min-w-0 flex-wrap gap-2">
          {hasSupport && <SecondaryButton onClick={() => setOpen({ what: 'give' })} className="min-h-10" data-hosted-action="giveHelp">{t('studio.hosted.help.give')}</SecondaryButton>}
          {doors.length === 1 && <DangerButton onClick={() => setOpen({ what: 'end', door: only! })} className="min-h-10" data-hosted-action="endHelp">{t('studio.hosted.help.end')}</DangerButton>}
        </div>
      )}
      <ShellLink href={`${studioHostedStatePath(orgSlug)}#keys`} className={`${LINK} self-start`} data-hosted-link="keys">{t('studio.hosted.help.all')}</ShellLink>
      {open?.what === 'give' && <GiveDialog client={client} orgId={orgId} watch={watch} onWatch={onWatch} onClose={close} />}
      {open?.what === 'end' && (
        <ConfirmDialog
          name="hosted-end-help" danger title={t('studio.hosted.help.endTitle')} confirmLabel={t('studio.hosted.help.end')} busyLabel={t('studio.runtimes.busy')} describe={watchProblem} onClose={close}
          description={<p dir="auto" className="wrap-anywhere">{t(open.door.state === 'open' ? 'studio.hosted.help.endText' : 'studio.hosted.help.endAsked', { name: open.door.person.name })}</p>}
          onConfirm={async () => {
            onWatch(await client.call('studio.hosted.endHelp', { params: { orgId }, body: { doorId: open.door.id } }))
            close()
          }}
        />
      )}
    </section>
  )
}

const FIELDS = { person: '', reason: '', hours: '2', withTexts: '', areas: '' } as const
type GiveField = keyof typeof FIELDS
const PATHS: Readonly<Record<string, GiveField>> = { person: 'person', reason: 'reason', hours: 'hours', areas: 'areas', withTexts: 'withTexts' }
const areasOf = (typed: string): string[] => typed.split(' ').filter(Boolean)
export function checkGive(fields: Readonly<Record<GiveField, string>>): FieldProblems<GiveField> {
  const found: FieldProblems<GiveField> = {}
  if (!Email.safeParse(fields.person.trim()).success) found.person = { key: 'studio.hosted.help.personWrong' }
  if (fields.reason.trim().length < 3) found.reason = { key: 'studio.hosted.help.reasonMissing' }
  if (fields.withTexts === 'yes' && areasOf(fields.areas).length === 0) found.areas = { key: 'studio.hosted.help.areasMissing' }
  return found
}

function GiveDialog({ client, orgId, watch, onWatch, onClose }: Pick<HelpCardProps, 'client' | 'orgId' | 'watch' | 'onWatch'> & { onClose(): void }) {
  const { t } = useTranslation()
  const once = useOnce()
  const { fields, id, parts, problems, busy, error, under, submit, forget } = useHostedForm<GiveField>({
    place: `hosted.help.${watch.hostedId}`, was: FIELDS, check: checkGive, of: PATHS, words: watchProblem,
    async send({ person, reason, hours, withTexts, areas }) {
      const body = { person: person.trim(), reason: reason.trim(), hours: Number(hours), withTexts: withTexts === 'yes', areas: withTexts === 'yes' ? areasOf(areas) : [] }
      onWatch(await once(body, (idempotencyKey) => client.call('studio.hosted.askHelp', { params: { orgId }, body }, { idempotencyKey })))
      onClose()
    },
  })
  const line = useLine(parts)
  const chosen = new Set(areasOf(fields.areas))
  const close = () => { forget(); onClose() }
  const pick = (area: string) => {
    if (!chosen.delete(area)) chosen.add(area)
    parts.onChange({ areas: [...chosen].join(' ') })
  }
  return (
    <SettingsDialog
      name="hosted-give-help" title={t('studio.hosted.help.giveTitle')} wide="lg" scrollBody busy={busy} onClose={close} onSubmit={submit} description={<p>{t('studio.hosted.help.giveText')}</p>}
      actions={<><SecondaryButton onClick={close} disabled={busy}>{t('common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy}>{busy ? t('studio.runtimes.busy') : t('studio.hosted.help.giveButton')}</PrimaryButton></>}
    >
      {line('person', t('studio.hosted.help.person'), { type: 'email', hint: t('studio.hosted.help.personHint'), maxLength: 320 })}
      <TextArea {...parts} field="reason" label={t('studio.hosted.help.reason')} hint={t('studio.hosted.help.reasonHint')} rows={2} mono={false} />
      <div className="flex min-w-0 flex-col gap-1.5">
        <label htmlFor={`${id}-hours`} className="text-label-sm font-medium">{t('studio.hosted.help.hours')}</label>
        <select id={`${id}-hours`} value={fields.hours} disabled={busy} onChange={(event) => parts.onChange({ hours: event.target.value })} className={`${FIELD} h-10 w-fit`} data-hosted-hours="">
          {Array.from({ length: W.hours }, (_, i) => <option key={i} value={i + 1}>{t('studio.hosted.help.hoursValue', { count: i + 1 })}</option>)}
        </select>
      </div>
      <Choice
        legend={t('studio.hosted.help.what')} name="withTexts" value={fields.withTexts === 'yes' ? 'yes' : 'no'} busy={busy} onPick={(value) => parts.onChange({ withTexts: value === 'yes' ? 'yes' : '' })}
        options={[
          { value: 'no', label: t('studio.hosted.help.sees.numbers'), hint: t('studio.hosted.help.numbersHint') },
          { value: 'yes', label: t('studio.hosted.help.withTexts'), hint: t(watch.areas.length > 0 ? 'studio.hosted.help.textsHint' : 'studio.hosted.help.noAreas'), disabled: watch.areas.length === 0 },
        ]}
      />
      {fields.withTexts === 'yes' && (
        <fieldset disabled={busy} className="flex min-w-0 flex-col gap-2" aria-describedby={problems.areas ? `${id}-areas-problem` : undefined} data-hosted-group="areas">
          <legend className="mb-1.5 text-label-sm font-medium">{t('studio.hosted.help.areas')}</legend>
          <div className="flex max-h-56 min-w-0 flex-col gap-2 overflow-y-auto">
            {watch.areas.map(({ id: area, name }) => (
              <label key={area} className="flex min-w-0 items-start gap-2 text-label-sm"><input type="checkbox" checked={chosen.has(area)} onChange={() => pick(area)} className="mt-0.5 size-4 shrink-0 accent-[var(--accent-solid)]" data-hosted-area={area} /><span dir="auto" className="min-w-0 wrap-anywhere">{name}</span></label>
            ))}
          </div>
          {problems.areas && <p id={`${id}-areas-problem`} role="alert" className="text-label-sm text-destructive">{t(problems.areas.key, problems.areas.values)}</p>}
        </fieldset>
      )}
      <Refused error={error} under={under} words={watchProblem} />
    </SettingsDialog>
  )
}
