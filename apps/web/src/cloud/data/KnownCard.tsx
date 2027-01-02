/** What administrators keep of people so that a column of a database can say whose a row is (ACR-5): a field such as the region, with the values of each person. */
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Plus, Tags } from 'lucide-react'
import { DATA_LIMITS, type DataPerson } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsCard } from '../../settings/components/SettingsCard'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { ListSearch } from '../../settings/components/SettingsList'
import { useSettled } from '../../settings/components/use-settled'
import { nameProps, shortName } from '../../shell/display'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { useUnsaved } from '../../specs/hooks/useUnsaved'
import { FIELD, LABEL } from '../looks'
import { useRows } from '../use-rows'
import { useStep } from '../use-step'
import { fieldsIn, isSame, linesOf, wrongOf, type FieldLine, type FieldWrong } from './known-draft'
import { NotRead, Pill, Refused } from './parts'
import { dataProblem, namesOf } from './words'

const SMALL = 'min-h-8 px-3 pointer-coarse:min-h-11'
const SEARCH_FROM = 8
const nameOf = ({ name, email }: Pick<DataPerson, 'name' | 'email'>): string => name || email || ''

export function KnownCard() {
  const { t } = useTranslation()
  const { orgId } = useCurrentOrg()
  const [text, setText] = useState('')
  const query = useSettled(text.trim(), 250)
  const [opened, setOpened] = useState<DataPerson | null>(null)
  const fields = useRef<readonly string[]>([])
  const read = useRows<DataPerson>(`${orgId}|${query}`, async (page, signal) => {
    const answer = await platform.call('data.people', { params: { orgId }, query: { ...page, ...(query && { query }) } }, { signal })
    fields.current = answer.fields
    return answer
  }, ({ id }) => id)
  const { items } = read
  return (
    <SettingsCard
      id="data-known" title={t('web.data.known.title')} subtitle={t('web.data.known.about')} icon={Tags}
      toolbar={query !== '' || text !== '' || (items?.length ?? 0) >= SEARCH_FROM ? <ListSearch label={t('web.data.known.search')} value={text} onChange={setText} /> : undefined}
    >
      {read.error !== null && <NotRead error={read.error} reading={read.reading} onRetry={read.again} />}
      {items === null && read.error === null && <p role="status" className="text-label text-secondary">{t('web.data.reading')}</p>}
      {items?.length === 0 && <p role="status" className="text-label text-secondary">{t('web.data.known.noneFound')}</p>}
      {items !== null && items.length > 0 && (
        <ul className={`flex min-w-0 flex-col divide-y divide-border rounded-md border border-border ${read.isOther ? 'opacity-60' : ''}`} aria-busy={read.isOther || undefined}>
          {items.map((person) => <OnePerson key={person.id} person={person} onChange={() => setOpened(person)} />)}
        </ul>
      )}
      {read.moreError !== null && <NotRead error={read.moreError} reading={read.reading} onRetry={read.more} />}
      {read.isMore && <SecondaryButton className="self-start" disabled={read.reading} onClick={read.more} data-more-known="">{t('web.data.more')}</SecondaryButton>}
      {opened && <KnownDialog person={opened} known={fields.current} onClose={() => setOpened(null)} onSaved={() => { setOpened(null); read.again() }} onOld={read.again} />}
    </SettingsCard>
  )
}

function OnePerson({ person, onChange }: { person: DataPerson; onChange(): void }) {
  const { t } = useTranslation()
  const { id, email, name, fields, groups, isConfirmed, mayAsk } = person
  const said = [name && email, groups.length > 0 && t('web.data.known.groups', { groups: namesOf(groups, t) })].filter(Boolean).join(' · ')
  const known = Object.entries(fields)
  return (
    <li className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5" data-known={id}>
      <span className="flex min-w-0 flex-1 basis-52 flex-col">
        <span className="text-label wrap-anywhere" {...nameProps(nameOf(person))} />
        {said && <span className="text-label-sm text-secondary wrap-anywhere">{said}</span>}
        <span className="text-label-sm wrap-anywhere" data-known-fields={known.length}>
          {known.length === 0 ? <span className="text-secondary">{t('web.data.known.nothing')}</span> : known.map(([field, values]) => <span key={field} className="block"><bdi>{t('web.data.known.fieldIs', { field, values: namesOf(values, t) })}</bdi></span>)}
        </span>
      </span>
      {!mayAsk && <Pill said={{ key: 'web.data.known.mayNotAsk', tone: 'quiet' }} />}
      {!isConfirmed && <Pill said={{ key: 'web.data.known.unconfirmed', tone: 'warn' }} />}
      <SecondaryButton className={SMALL} aria-haspopup="dialog" aria-label={t('web.data.known.changeOf', { name: nameOf(person) })} onClick={onChange} data-change-known="">{t('web.data.known.change')}</SecondaryButton>
    </li>
  )
}

interface KnownDialogProps {
  person: DataPerson
  /** Every field that somebody has. */
  known: readonly string[]
  onClose(): void
  onSaved(): void
  onOld(): void
}
function KnownDialog({ person, known, onClose, onSaved, onOld }: KnownDialogProps) {
  const { t } = useTranslation()
  const id = useId()
  const { orgId } = useCurrentOrg()
  const [lines, setLines] = useState<readonly FieldLine[]>(() => (Object.keys(person.fields).length > 0 ? linesOf(person.fields) : [{ key: 0, name: '', values: '' }]))
  const next = useRef(lines.length)
  const [wrong, setWrong] = useState<ReadonlyMap<number, FieldWrong>>(new Map())
  const { busy, error, run, clear } = useStep()
  const isDirty = !isSame(fieldsIn(lines), person.fields)
  useUnsaved(isDirty, 'web.data.known.leaving')
  const change = (key: number, what: Partial<FieldLine>) => {
    clear()
    setWrong(new Map())
    setLines((last) => last.map((line) => (line.key === key ? { ...line, ...what } : line)))
  }
  const add = () => {
    const key = next.current++
    setLines((last) => [...last, { key, name: '', values: '' }])
    requestAnimationFrame(() => document.getElementById(`${id}-${key}-name`)?.focus())
  }
  const remove = (key: number) => {
    clear()
    setWrong(new Map())
    setLines((last) => last.filter((line) => line.key !== key))
    // the button that had the focus is gone
    document.getElementById(`${id}-add`)?.focus()
  }
  const save = () => {
    const found = wrongOf(lines)
    setWrong(found)
    const [first] = found
    if (first) return document.getElementById(`${id}-${first[0]}-${first[1] === 'name' || first[1] === 'twice' ? 'name' : 'values'}`)?.focus()
    if (!isDirty) return onClose()
    run(async () => {
      try {
        await platform.call('data.putPerson', { params: { orgId, userId: person.id }, body: { expectedVersion: person.version, fields: fieldsIn(lines) } })
        onSaved()
      } catch (refused) {
        if (dataProblem(refused).isOld) onOld()
        throw refused
      }
    })
  }
  const max = { name: DATA_LIMITS.fieldChars, twice: 0, values: DATA_LIMITS.fieldValues, long: DATA_LIMITS.fieldValueChars } as const
  const isFull = lines.length >= DATA_LIMITS.fields
  return (
    <SettingsDialog
      name="data-known" wide scrollBody busy={busy} title={<span className="wrap-anywhere">{t('web.data.known.dialog', { name: shortName(nameOf(person), 60) })}</span>} description={<p>{t('web.data.known.dialogAbout')}</p>} onClose={onClose} onSubmit={save}
      actions={<><SecondaryButton onClick={onClose} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy} data-save="">{t(busy ? 'web.data.form.saving' : 'web.data.form.save')}</PrimaryButton></>}
    >
      <datalist id={`${id}-known`}>{known.map((field) => <option key={field} value={field} />)}</datalist>
      {lines.map(({ key, name, values }) => {
        const is = wrong.get(key)
        const [nameWrong, valuesWrong] = [is === 'name' || is === 'twice', is === 'values' || is === 'long']
        const at = `${id}-${key}`
        return (
          <fieldset key={key} disabled={busy} className="flex min-w-0 flex-col gap-3 rounded-md border border-border p-3" data-known-field={name}>
            <legend className="sr-only">{name || t('web.data.known.field')}</legend>
            <div className="flex min-w-0 flex-wrap items-start gap-3">
              <div className="flex min-w-0 flex-1 basis-40 flex-col gap-1">
                <label htmlFor={`${at}-name`} className={LABEL}>{t('web.data.known.field')}</label>
                <input
                  id={`${at}-name`} type="text" dir="auto" autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={DATA_LIMITS.fieldChars} list={`${id}-known`} value={name} onChange={({ target }) => change(key, { name: target.value })}
                  aria-invalid={nameWrong || undefined} aria-describedby={nameWrong ? `${at}-wrong` : `${at}-name-hint`} className={`${FIELD} h-9 max-sm:h-11 w-full`} data-field-name=""
                />
                <p id={`${at}-name-hint`} className="text-label-sm text-secondary">{t('web.data.known.fieldHint')}</p>
              </div>
              <div className="flex min-w-0 flex-[2] basis-52 flex-col gap-1">
                <label htmlFor={`${at}-values`} className={LABEL}>{t('web.data.known.values')}</label>
                <textarea
                  id={`${at}-values`} dir="auto" rows={Math.min(6, Math.max(2, values.split('\n').length))} autoComplete="off" spellCheck={false} value={values} onChange={({ target }) => change(key, { values: target.value })}
                  aria-invalid={valuesWrong || undefined} aria-describedby={valuesWrong ? `${at}-wrong` : `${at}-values-hint`} className={`${FIELD} w-full py-1.5`} data-field-values=""
                />
                <p id={`${at}-values-hint`} className="text-label-sm text-secondary">{t('web.data.known.valuesHint')}</p>
              </div>
            </div>
            {is && <p id={`${at}-wrong`} role="alert" className="text-label-sm text-destructive">{t(`web.data.known.wrong.${is}`, { max: formatNumber(max[is]) })}</p>}
            <SecondaryButton className={`${SMALL} self-start`} onClick={() => remove(key)} aria-label={name ? t('web.data.known.removeOne', { field: name }) : t('web.data.known.removeEmpty')} data-remove-field="">{t('web.data.known.remove')}</SecondaryButton>
          </fieldset>
        )
      })}
      <SecondaryButton id={`${id}-add`} className={`${SMALL} gap-2 self-start`} disabled={busy || isFull} onClick={add} data-add-field=""><Plus aria-hidden="true" className="size-4" />{t('web.data.known.add')}</SecondaryButton>
      {isFull && <p className="text-label-sm text-secondary">{t('web.data.known.full', { max: formatNumber(DATA_LIMITS.fields) })}</p>}
      <Refused error={error} />
    </SettingsDialog>
  )
}
