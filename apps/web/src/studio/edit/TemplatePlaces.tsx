/**
 * What a template needs (FIL-4, docs/agents/written-files.md#a-template), below the field that names it: each value that its places take, what fills it,
 * and for a value that nobody fills yet the values of the run to choose from. The same for a text in Markdown with places.
 */
import { useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { Check, ChevronRight, PenLine } from 'lucide-react'
import type { KnownSystems } from '@nexgile/agent-spec/apps'
import { formAt } from '@nexgile/agent-spec/forms'
import { type PackageFiles, wordsOf } from '@nexgile/agent-spec/files'
import type { GroupsOn } from '@nexgile/agent-spec/new-parts'
import { filePath, filesForTemplates, partOfPath, type StepPath } from '@nexgile/agent-spec/schema'
import { isOfficeKind, kindOfTemplate, placesAt, proposalsFor, type Needed } from '@nexgile/agent-spec/template-places'
import { formatList } from '../../format'
import { FOCUS } from '../changes/parts'
import { InAndOut } from '../files/NoText'
import { originOf, ValueChoice } from '../form/ValueChoice'

export interface TemplatePlacesProps {
  files: PackageFiles
  file: string
  /** Of the step or the entry of an agent that has the template or the text. */
  path: StepPath
  systems?: KnownSystems
  /** The new parts that are switched on: they say which values are offered. */
  groupsOn: GroupsOn
  titles: ReadonlyMap<string, string>
  disabled: boolean
  /** Values for `with`, by their names, as one change. */
  onFill(values: Record<string, string>): void
  /** Another file for the template of this name. */
  onReplace(name: string, words: string): void
}

/** With more of them, a person wants to see first how many there are. */
const SHORT = 6

/** What the template does with it: one value says nothing more. */
export function howUsed(t: TFunction, { is, inside }: Needed): string | null {
  const names = inside.length > 0 ? formatList(inside) : null
  if (is === 'part') return names === null ? t('studio.edit.places.whenThere') : t('studio.edit.places.eachOf', { names })
  return names === null ? null : t('studio.edit.places.with', { names })
}

/** A page and a file of XML are texts, which the view "Code" opens. The others need their program. */
export const howToChange = (template: string) => (isOfficeKind(kindOfTemplate(template) ?? '') ? 'studio.edit.places.change' as const : 'studio.edit.places.changeText' as const)

/** Nobody fills it, or what fills it has not all that the template takes of it. */
const isOpenPlace = ({ state, lacks }: Needed): boolean => state === 'missing' || lacks.length > 0

export function TemplatePlaces({ files, file, path, systems, groupsOn, titles, disabled, onFill, onReplace }: TemplatePlacesProps) {
  const { t } = useTranslation()
  const id = useId()
  const place = path.join('.')
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the path is a new list each time
  const known = useMemo(() => placesAt(files, file, path, systems), [files, file, place, systems])
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const proposals = useMemo(() => (known ? proposalsFor(files, file, path, known.needed, systems) : new Map()) as ReturnType<typeof proposalsFor>, [files, file, place, systems, known])
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const template = useMemo(() => formAt(files, file, [...path, 'template'], systems)?.value, [files, file, place, systems])
  const [opened, setOpened] = useState<boolean | null>(null)
  if (!known) return null
  const { needed, problems } = known
  const missing = needed.filter(isOpenPlace)
  const isOpen = opened ?? (missing.length > 0 || needed.length <= SHORT)
  const bytes = typeof template === 'string' ? files.get(filePath('templates', template)) : undefined
  const isWorkflow = partOfPath(file)?.part === 'workflows'
  const sayOf = (name: string) => {
    const from = originOf(t, titles, isWorkflow, proposals.get(name)!)
    return t('studio.edit.places.proposed', from)
  }
  return (
    <div className="flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-sunken p-2.5 text-label-sm" data-template-places={missing.length}>
      {problems.length > 0 && (
        <div className="min-w-0 text-destructive wrap-anywhere" data-template-problems={problems.length}>
          <p>{t('studio.edit.places.broken')}</p>
          <ul className="ms-4 list-disc">{problems.slice(0, 5).map(({ where, message }, index) => <li key={index} dir="auto">{where === '' ? message : t('studio.edit.places.problemAt', { where, message })}</li>)}</ul>
        </div>
      )}
      {needed.length === 0 ? problems.length === 0 && <p className="text-secondary">{t('studio.edit.places.none', { example: '{{order}}' })}</p> : (
        <>
          <button type="button" aria-expanded={isOpen} aria-controls={`${id}-list`} onClick={() => setOpened(!isOpen)} className={`flex min-h-7 min-w-0 items-center gap-1.5 rounded-md text-start ${FOCUS}`} data-open-places="">
            <ChevronRight aria-hidden="true" className={`size-4 shrink-0 text-secondary ${isOpen ? 'rotate-90' : 'rtl:rotate-180'}`} />
            <span className="min-w-0 font-medium wrap-anywhere" role="status">{missing.length === 0 ? t('studio.edit.places.all', { count: needed.length }) : t('studio.edit.places.missing', { count: missing.length, all: needed.length })}</span>
          </button>
          <ul id={`${id}-list`} hidden={!isOpen} className="flex min-w-0 flex-col divide-y divide-border">
            {isOpen && needed.map((one) => {
              const how = howUsed(t, one)
              const field = isOpenPlace(one) && !disabled ? formAt(files, file, [...path, 'with', one.name], systems) : null
              return (
                <li key={one.name} className="flex min-w-0 flex-col gap-1 py-1.5" data-place={one.name} data-place-state={one.state}>
                  <div className="flex min-w-0 items-start gap-2">
                    <span className="min-w-0 flex-1 wrap-anywhere"><code dir="ltr" className="font-mono">{one.name}</code>{how && <span className="text-secondary">{` ${how}`}</span>}</span>
                    <span className={`inline-flex shrink-0 items-center gap-1 ${isOpenPlace(one) ? 'text-destructive' : 'text-secondary'}`}>
                      {one.state === 'filled' && one.lacks.length === 0 && <Check aria-hidden="true" className="size-3.5" />}
                      {one.state === 'written' && <PenLine aria-hidden="true" className="size-3.5" />}
                      {t(`studio.edit.places.state.${one.lacks.length > 0 ? 'lacking' : one.state}`)}
                    </span>
                  </div>
                  {one.lacks.length > 0 && <p className="text-destructive wrap-anywhere">{t(one.is === 'part' ? 'studio.edit.places.entryLacks' : 'studio.edit.places.lacks', { names: formatList(one.lacks) })}</p>}
                  {field && <ValueChoice groupsOn={groupsOn} files={files} systems={systems} file={file} field={field} label={one.name} titles={titles} onChoose={(text) => onFill({ [one.name]: text })} />}
                </li>
              )
            })}
          </ul>
          {proposals.size > 0 && !disabled && (
            <div className="flex min-w-0 flex-col items-start gap-1">
              <button type="button" onClick={() => onFill(Object.fromEntries([...proposals].map(([name, { text }]) => [name, text])))} aria-describedby={`${id}-same`} className={`inline-flex min-h-8 items-center rounded-lg border border-border bg-background px-2.5 font-medium hover:bg-fill-hover ${FOCUS}`} data-fill-same={proposals.size}>
                {t('studio.edit.places.fill', { count: proposals.size })}
              </button>
              <p id={`${id}-same`} className="text-secondary wrap-anywhere">{formatList([...proposals.keys()].map(sayOf))}</p>
            </div>
          )}
        </>
      )}
      {bytes && typeof template === 'string' && (
        <div className="flex min-w-0 flex-col gap-1.5">
          <p className="text-secondary">{t(howToChange(template))}</p>
          <InAndOut path={filePath('templates', template)} words={wordsOf(bytes)} accept={filesForTemplates([kindOfTemplate(template)!])} onReplace={disabled ? undefined : (words) => onReplace(template, words)} />
        </div>
      )}
    </div>
  )
}
