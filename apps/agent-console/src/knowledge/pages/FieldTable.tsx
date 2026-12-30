/** Which field of an index of the company is which of ours, what the test found in each of them, and who may see a part. */
import { type ReactNode, useId, useRef, useState } from 'react'
import { useTexts } from '../../state/console.tsx'
import { FIELD } from '../../ui/field.ts'
import { FormGrid } from '../../http-services/pages/Fields.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Field } from '../../ui/PageField.tsx'
import { Pill } from '../../ui/Pill.tsx'
import { Cell, Row, RowName, Table } from '../../ui/Table.tsx'
import { Tick } from '../../ui/Tick.tsx'
import { useFocusAfterDrawing } from '../../ui/use-focus.ts'
import type { Store } from '../index-names.ts'
import { type AboutIndex, fieldText, type Found, foundText, inOrderOfUse, kindText, LEAST_REASON, OUR_FIELDS, type OurField, RIGHTS, type RightsIn } from '../index-form.ts'

type Wrong = ReadonlyMap<string, ReactNode>
interface FieldTableProps {
  about: AboutIndex
  /** Those that the index has, as far as somebody has heard of them. */
  fields: Found['fields']
  /** Null: nothing was tested that still stands here. */
  found: Found | null
  wrong: Wrong
  choose(ours: OurField, field: string): void
}

export function FieldTable({ about, fields, found, wrong, choose }: FieldTableProps) {
  const texts = useTexts()
  const { t } = texts
  const columns = [
    { id: 'ours', name: t('bases.index.column.ours'), className: 'sm:w-[30%]' },
    { id: 'field', name: t('bases.index.column.field'), className: 'sm:w-[35%]' },
    { id: 'found', name: t('bases.index.column.found') },
  ]
  return (
    <Table label={t('bases.index.fields')} columns={columns} look="short">
      {OUR_FIELDS.filter((ours) => !(ours === 'rights' && about.asPerson)).map((ours) => {
        const field = about.fields[ours] ?? ''
        const matched = found?.matched.find((one) => one.ours === ours && (one.field ?? '') === field)
        const known = fields.find(({ name }) => name === field)
        const { tone, text } = matched && found ? foundText(texts, matched, found) : { tone: 'none' as const, text: known ? kindText(texts, known) : '' }
        return (
          <Row key={ours} data-ours={ours}>
            <RowName className="align-middle @max-md:font-medium">{t(`bases.index.our.${ours}`)}</RowName>
            <Cell of="field" className="align-middle @max-md:mt-1">
              <FieldOfIndex ours={ours} chosen={field} fields={fields} error={wrong.get(`fields.${ours}`) ?? null} choose={(name) => choose(ours, name)} />
            </Cell>
            <Cell className="align-middle @max-md:mt-1">{text !== '' && <Pill tone={tone}>{text}</Pill>}</Cell>
          </Row>
        )
      })}
    </Table>
  )
}

const TYPED = '\0typed'

/** One of those that the index has. A store does not always say them all, so somebody can write the name of another one. */
function FieldOfIndex({ ours, chosen, fields, error, choose }: { ours: OurField; chosen: string; fields: Found['fields']; error: ReactNode; choose(name: string): void }) {
  const texts = useTexts()
  const { t } = texts
  const id = useId()
  const [isTyped, setTyped] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const focusOn = useFocusAfterDrawing()
  const shared = { id, 'aria-label': t('bases.index.fieldFor', { ours: t(`bases.index.our.${ours}`) }), 'aria-invalid': error !== null, 'aria-describedby': error === null ? undefined : `${id}-error`, className: FIELD }
  return (
    <div data-field={`fields.${ours}`} className="mt-0">
      {isTyped || fields.length === 0 ? (
        <input ref={input} {...shared} value={chosen} maxLength={256} spellCheck={false} autoComplete="off" autoCapitalize="none" onChange={(event) => choose(event.target.value)} />
      ) : (
        <select
          {...shared}
          value={chosen}
          onChange={(event) => {
            if (event.target.value !== TYPED) return choose(event.target.value)
            setTyped(true)
            focusOn(() => input.current)
          }}
        >
          <option value="">{t('bases.index.noField')}</option>
          {chosen !== '' && !fields.some(({ name }) => name === chosen) && <option value={chosen}>{fieldText(texts, chosen)}</option>}
          {inOrderOfUse(fields, ours).map((one) => (
            <option key={one.name} value={one.name}>
              {fieldText(texts, one.name)}
            </option>
          ))}
          <option value={TYPED}>{t('bases.index.otherField')}</option>
        </select>
      )}
      {error !== null && (
        <p id={`${id}-error`} className="mt-1 text-label font-medium text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}

/** What stands in the field of the rights, and whether anybody here has one of those groups. */
export function WhoMaySee({ about: { rights, everybody }, readers, wrong, set }: { about: AboutIndex; readers: Found['readers']; wrong: Wrong; set(place: string, next: Partial<AboutIndex>): void }) {
  const { t } = useTexts()
  return (
    <div className="space-y-2">
      <FormGrid>
        <Field field="rights" label={t('bases.index.field.rights')} error={wrong.get('rights') ?? null}>
          {(given) => (
            <select {...given} value={rights ?? 'groups'} onChange={(event) => set('rights', { rights: event.target.value as RightsIn })}>
              {RIGHTS.map((one) => (
                <option key={one} value={one}>
                  {t(`bases.index.rights.${one}`)}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field field="everybody" label={t('bases.index.field.everybody')} hint={t('bases.index.field.everybody.hint')} error={wrong.get('everybody') ?? null}>
          {(given) => <input {...given} value={everybody} maxLength={200} spellCheck={false} autoComplete="off" autoCapitalize="none" onChange={(event) => set('everybody', { everybody: event.target.value })} />}
        </Field>
      </FormGrid>
      {readers && readers.read > 0 && <p className={`text-label ${readers.known === 0 ? 'font-medium text-destructive' : 'text-secondary'}`}>{t(readers.known === 0 ? 'bases.index.readers.none' : 'bases.index.readers', { known: readers.known, count: readers.read })}</p>}
    </div>
  )
}

/** Without a field for the rights nobody is kept from anything, so an administrator says why that is right. */
/** Why an administrator says so. */
function Why({ field, reason, error, set }: { field: string; reason: string; error: ReactNode; set(reason: string): void }) {
  const { t } = useTexts()
  return (
    <Field field={field} label={t('bases.index.open.reason')} hint={t('bases.index.open.reason.hint', { count: LEAST_REASON })} error={error}>
      {(given) => <textarea {...given} rows={2} value={reason} maxLength={500} onChange={(event) => set(event.target.value)} />}
    </Field>
  )
}

/** Our own index there: only vectors go into it, until an administrator says that the texts may, too. */
export function TextsThere({ about: { textsReason }, store: { title, texts }, wrong, set }: { about: AboutIndex; store: Pick<Store, 'title' | 'texts'>; wrong: Wrong; set(reason: string | null): void }) {
  const { t } = useTexts()
  const error = wrong.get('texts') ?? null
  return (
    <div className="max-w-prose space-y-3">
      <Tick field="texts" label={t('bases.index.texts.tick')} hint={t(texts === 'must' ? 'bases.index.texts.must' : 'bases.index.texts.may', { store: visible(title) })} error={textsReason === null ? error : null} isOn={textsReason !== null} set={(isOn) => set(isOn ? '' : null)} />
      {textsReason !== null && <Why field="texts.reason" reason={textsReason} error={error} set={set} />}
    </div>
  )
}

export function OpenToAll({ about: { openReason }, isAsked, wrong, set }: { about: AboutIndex; /** Nothing names who may see a part. */ isAsked: boolean; wrong: Wrong; set(reason: string | null): void }) {
  const { t } = useTexts()
  const error = wrong.get('open_to_all') ?? null
  return (
    <Notice>
      <p className="max-w-prose">
        <strong>{t('bases.index.open')}</strong> {t('bases.index.open.more')}
      </p>
      {isAsked && (
        <div className="mt-2 space-y-3">
          <Tick field="open_to_all" label={t('bases.index.open.tick')} error={openReason === null ? error : null} isOn={openReason !== null} set={(isOn) => set(isOn ? '' : null)} />
          {openReason !== null && <Why field="open_to_all.reason" reason={openReason} error={error} set={set} />}
        </div>
      )}
    </Notice>
  )
}

/** Some stores know by themselves who may see what, when they are asked in the name of that person. */
export function AskAsPerson({ about: { asPerson }, title, wrong, set }: { about: AboutIndex; title: string; wrong: Wrong; set(place: string, next: Partial<AboutIndex>): void }) {
  const { t } = useTexts()
  return <Tick field="ask_as_person" label={t('bases.index.asPerson')} hint={t('bases.index.asPerson.more', { store: visible(title) })} error={wrong.get('ask_as_person') ?? null} isOn={asPerson} set={(isOn) => set('ask_as_person', { asPerson: isOn })} />
}
