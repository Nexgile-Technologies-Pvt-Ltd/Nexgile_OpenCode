/**
 * The form of a match (ONE-3): which two lists, and which field of the one is compared with which of the other. Two objects that somebody chose are looked through for names, streets
 * and phones, so mostly there is nothing to write. From where on a pair is sure has a value that was measured, and can be changed.
 */
import { Plus, X } from 'lucide-react'
import { MAP_MATCH_FIELDS, type MapMatchField } from '@nexgile/platform-client'
import { formatList } from '../../format'
import { Notice } from '../../pages/page-parts'
import type { MapCalls } from '../../studio/ontology/map-calls'
import type { MapKey } from '../../studio/ontology/map-entry'
import { useMapText } from '../../studio/ontology/map-text'
import { LABEL } from '../../studio/ontology/parts'
import { fieldsOf, INPUT, Labelled, TEXT_BUTTON, textOf, withField, type Fields } from '../../studio/ontology/questions/form-parts'
import type { CompanyFilters } from '../place'
import type { Named } from '../plain'
import type { ReadEntries } from '../read'
import { EntryPicker } from '../write/EntryPicker'
import { FieldSelect } from '../write/KeyFields'
import { closedFields, comparedIn, guessCompared, objectOf, SIDES, withCompared, type ComparedField, type Side } from './match-fields'

/** As in packages/data-across/src/match/decide.ts: measured with made-up and public lists (docs/agents/matching.md). */
export const USUAL = { sure: 0.92, look: 0.6 } as const
const MOST_TOGETHER = 4

export interface MatchFieldsProps {
  content: Fields
  disabled: boolean
  calls: Pick<MapCalls<CompanyFilters>, 'list'>
  named: Named
  /** What the two objects say, as far as they were read. */
  read: ReadEntries
  onPick(key: MapKey | null, title: string): void
  onChange(content: Record<string, unknown>): void
}

export function MatchFields({ content, disabled, calls, named, read, onPick, onChange }: MatchFieldsProps) {
  const t = useMapText()
  const objectsRead = SIDES.map((side) => read.get(`object/${objectOf(content, side)}`))
  const [from, to] = objectsRead
  const lines = comparedIn(content)
  // it is written only when the person takes it: a program does not know what a field means
  const guessed = lines.length === 0 && from && to ? guessCompared(from, to) : []
  const nameOf = (side: Side): string => { const id = objectOf(content, side); return id === '' ? t(`companyMap.match.write.side.${side}`) : named.titleOf({ kind: 'object', id }) }
  const setLines = (next: readonly ComparedField[]) => onChange(withCompared(content, next))
  const setNames = (as: MapMatchField, side: Side, names: string[]) => setLines(lines.map((line) => (line.as === as ? { ...line, [side]: names } : line)))
  const free = MAP_MATCH_FIELDS.filter((as) => !lines.some((line) => line.as === as))
  const closed = closedFields(content, read)
  const choose = (side: Side, key: MapKey | null, title: string) => {
    onPick(key, title)
    // other fields belong to another object
    const same = key !== null && key.id === objectOf(content, side)
    onChange(same ? { ...content } : withField({ ...content, [side]: { object: key?.id ?? '' } }, 'compare', undefined))
  }
  const border = (name: 'sure' | 'look') => (
    <Labelled label={t(`companyMap.match.write.${name}`)} hint={t(`companyMap.match.write.${name}Hint`)}>
      {(ids) => (
        <input
          {...ids} type="number" inputMode="decimal" min={0.05} max={0.999} step={0.01} placeholder={String(USUAL[name])} value={typeof content[name] === 'number' ? content[name] : ''} disabled={disabled} className={INPUT} data-match-border={name}
          onChange={({ target }) => onChange(withField(content, name, target.value === '' || Number.isNaN(target.valueAsNumber) ? undefined : target.valueAsNumber))}
        />
      )}
    </Labelled>
  )
  return (
    <div className="flex min-w-0 flex-col gap-4" data-match-fields={lines.length}>
      <div className="grid min-w-0 gap-4 sm:grid-cols-2">
        {SIDES.map((side) => {
          const id = objectOf(content, side)
          const key = id === '' ? null : { kind: 'object' as const, id }
          return (
            <div key={side} className="min-w-0" data-change-group={side}>
              <EntryPicker
                name={side} label={t(`companyMap.match.write.${side}`)} hint={t(`companyMap.match.write.${side}Hint`)} kinds={['object']} value={key} title={key && named.titleOf(key)} calls={calls} disabled={disabled}
                onChange={(next, title) => choose(side, next, title)}
              />
            </div>
          )
        })}
      </div>
      <fieldset className="flex min-w-0 flex-col gap-3" data-change-group="compare">
        <legend className={`${LABEL} mb-1`}>{t('companyMap.match.write.compare')}</legend>
        {guessed.length > 0 && (
          <div className="flex min-w-0 flex-wrap items-center gap-3 rounded-lg border border-border bg-sunken p-3 text-label-sm" data-match-guess={guessed.length}>
            <p className="min-w-0 flex-1 basis-64">{t('companyMap.match.write.guess', { fields: formatList(guessed.map(({ as }) => t(`companyMap.match.field.${as}`))) })}</p>
            <button type="button" disabled={disabled} onClick={() => setLines(guessed)} className={TEXT_BUTTON} data-match-take="">{t('companyMap.match.write.take')}</button>
          </div>
        )}
        {lines.length > 0 && (
          <ul role="list" className="flex min-w-0 flex-col gap-3">
            {lines.map(({ as, ...line }) => (
              <li key={as} className="flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-background p-3" data-match-line={as}>
                <div className="flex min-w-0 items-start justify-between gap-2">
                  <p className="min-w-0 text-label font-medium first-letter:uppercase">{t(`companyMap.match.field.${as}`)}</p>
                  <button type="button" aria-label={t('companyMap.match.write.remove', { field: t(`companyMap.match.field.${as}`) })} disabled={disabled} onClick={() => setLines(lines.filter((one) => one.as !== as))} className="-m-1 grid size-8 shrink-0 place-items-center rounded-md text-secondary hover:bg-fill-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" data-match-remove={as}><X aria-hidden="true" className="size-4" /></button>
                </div>
                <div className="grid min-w-0 gap-3 sm:grid-cols-2">
                  {SIDES.map((side, at) => {
                    const names = line[side].length === 0 ? [''] : line[side]
                    return (
                      <div key={side} className="flex min-w-0 flex-col gap-1.5">
                        {names.map((name, index) => (
                          <FieldSelect
                            key={index} label={t(index === 0 ? 'companyMap.match.write.fieldOf' : 'companyMap.match.write.andField', { name: nameOf(side) })} fields={fieldsOf(objectsRead[at]?.fields)} value={name} disabled={disabled} at={`${as}.${side}.${index}`}
                            // an empty one after the first is taken out again
                            onChange={(next) => setNames(as, side, names.map((one, place) => (place === index ? next : one)).filter((one, place) => one !== '' || place === 0))}
                          />
                        ))}
                        {names.length < MOST_TOGETHER && names.at(-1) !== '' && <button type="button" disabled={disabled} onClick={() => setNames(as, side, [...names, ''])} className={`${TEXT_BUTTON} inline-flex items-center gap-1`} data-match-and={`${as}.${side}`}><Plus aria-hidden="true" className="size-3.5" />{t('companyMap.match.write.together')}</button>}
                      </div>
                    )
                  })}
                </div>
              </li>
            ))}
          </ul>
        )}
        {free.length > 0 && (
          <Labelled label={t('companyMap.match.write.add')}>
            {(ids) => (
              <select {...ids} value="" disabled={disabled} onChange={({ target }) => { const as = free.find((one) => one === target.value); if (as) setLines([...lines, { as, from: [''], to: [''] }]) }} className={INPUT} data-match-add="">
                <option value="">{t('studio.map.questions.form.choose')}</option>
                {free.map((as) => <option key={as} value={as}>{t(`companyMap.match.field.${as}`)}</option>)}
              </select>
            )}
          </Labelled>
        )}
      </fieldset>
      {closed.length > 0 && <Notice tone="info"><p data-match-closed={closed.length}>{t('companyMap.match.write.closed', { count: closed.length, fields: formatList(closed.map(({ title, object }) => t('companyMap.match.write.closedField', { field: title, name: named.titleOf({ kind: 'object', id: object }) }))) })}</p></Notice>}
      <details className="min-w-0" open={content.sure !== undefined || content.look !== undefined || undefined} data-match-write="borders">
        <summary className="w-fit cursor-pointer rounded-sm text-label-sm font-medium text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">{t('companyMap.match.write.borders')}</summary>
        <div className="mt-2 grid min-w-0 gap-4 sm:grid-cols-2">{border('sure')}{border('look')}</div>
      </details>
      <details className="min-w-0" open={SIDES.some((side) => textOf(fieldsOf(content[side]).changed) !== '') || undefined} data-match-write="changed">
        <summary className="w-fit cursor-pointer rounded-sm text-label-sm font-medium text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">{t('companyMap.match.write.changed')}</summary>
        <p className="mt-1 text-label-sm text-secondary">{t('companyMap.match.write.changedHint')}</p>
        <div className="mt-2 grid min-w-0 gap-4 sm:grid-cols-2">
          {SIDES.map((side, at) => (
            <FieldSelect
              key={side} label={t('companyMap.match.write.fieldOf', { name: nameOf(side) })} fields={fieldsOf(objectsRead[at]?.fields)} value={textOf(fieldsOf(content[side]).changed)} disabled={disabled} at={`changed.${side}`}
              onChange={(name) => onChange({ ...content, [side]: withField(fieldsOf(content[side]), 'changed', name || undefined) })}
            />
          ))}
        </div>
      </details>
    </div>
  )
}
