/**
 * What an impact report starts from (IMP-1): the rules the spec changes, the files its design names, and the names people
 * added. Whoever may edit the spec adds a name, takes one away, and chooses which of several things of a name is meant;
 * each of these has the spec looked at again. A spec with no starting point says how to get some.
 */
import { useKeptOpen } from '../../shell/kept-place'
import { SPECS_LIST } from '../components/specs-styles'
import { useContext, useId, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { CODE_USES_LIMITS, IMPACT_LIMITS, type ImpactName, type ImpactReport, type ImpactStart } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { FileLink } from '../code-uses/UsesResult'
import { oneLine, whatWord } from '../code-uses/model'
import { OnlyRead } from '../components/only-read'
import { emptied } from '../hooks/emptied'
import { FIELD, Labelled } from '../urgent/parts'
import { withChoice, withName } from './model'

const SMALL = 'h-7 !px-2 text-label-sm'
/** What has columns. A constant or a field of a class is looked for by its name in the same way, and is no column. */
const WITH_COLUMNS = new Set(['table', 'view', 'data_set', 'record'])

function withoutWords(column: NonNullable<ImpactStart['column']>, thing: ImpactStart['things'][number] | undefined): [string, Record<string, unknown>] {
  const values = { count: column.without, uses: formatNumber(column.without), column: column.name }
  return thing && !WITH_COLUMNS.has(thing.what) ? ['specs.impact.starts.withoutMember', { ...values, thing: thing.name }] : ['specs.codeUses.byNameWithout', values]
}
/** Starts on the page before **Show all**. */
const LISTED = 10

function StartRow({ start, partly, names, busy, onNames }: { start: ImpactStart; /** Some repositories were looked at. */ partly: boolean; names: readonly ImpactName[]; busy: boolean; onNames: ((names: ImpactName[]) => void) | null }) {
  const { t } = useTranslation()
  const { rule, things, state } = start
  const added = start.origin === 'name' ? names.find((n) => n.name === start.name) : undefined
  return (
    <li className="flex min-w-0 flex-col gap-1 px-3 py-2 text-label-sm" data-impact-start={start.name} data-impact-start-state={state}>
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
        <bdi className="min-w-0 font-mono font-medium wrap-anywhere">{start.name}{start.lines && `:${start.lines.from}${start.lines.to > start.lines.from ? `-${start.lines.to}` : ''}`}</bdi>
        {start.repository && <span className="text-foreground/70 wrap-anywhere">{t('specs.codeUses.in', { name: start.repository })}</span>}
        {onNames && added && (
          <SecondaryButton className={`${SMALL} ms-auto`} disabled={busy} aria-label={t('specs.impact.starts.removeLabel', { name: start.name })} onClick={() => onNames(names.filter((n) => n !== added))} data-impact-remove-name={start.name}>
            {t('specs.impact.starts.remove')}
          </SecondaryButton>
        )}
      </div>
      {rule && <p className="text-foreground/70 wrap-anywhere">{t(rule.changed ? 'specs.impact.starts.ruleChanged' : 'specs.impact.starts.ruleLinked', { rule: rule.ref ? `${rule.ref} ${rule.text}` : rule.text, feature: rule.feature })}</p>}
      {start.origin === 'file' && <p className="text-foreground/70">{t('specs.impact.starts.file')}</p>}
      {state === 'found' && <p className="text-foreground/70">{start.total === 0 ? t('specs.impact.starts.unused') : t('specs.impact.starts.found', { count: start.direct, direct: formatNumber(start.direct), total: formatNumber(start.total) })}{(start.risk === 'high' || start.risk === 'critical') && <strong className="font-medium text-foreground"> {t(start.risk === 'high' ? 'specs.impact.risk.high' : 'specs.impact.risk.critical')}</strong>}</p>}
      {state === 'not_found' && <p>{t(start.origin === 'file' ? 'specs.impact.starts.fileNotFound' : start.origin === 'rule' ? 'specs.impact.starts.noCodeThere' : 'specs.impact.starts.notFound')}</p>}
      {state === 'not_asked' && <p className="text-foreground/70">{t(partly && start.repository === null ? 'specs.impact.starts.notFoundPartly' : 'specs.impact.starts.notAsked')}</p>}
      {start.column && start.column.without > 0 && <p className="text-foreground/70">{t(...withoutWords(start.column, things[0]))}</p>}
      {state === 'choose' && (
        <div className="flex min-w-0 flex-col gap-1.5" data-impact-choose={start.name}>
          <p className="font-medium">{t('specs.codeUses.which', { name: start.name })}</p>
          <ul className="flex min-w-0 flex-col gap-1.5">
            {things.map((thing) => (
              <li key={thing.match} className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
                {onNames && added && (
                  <SecondaryButton className={SMALL} disabled={busy} aria-label={t('specs.impact.starts.chooseLabel', { name: thing.name, what: whatWord(thing.what, t), place: thing.file ?? thing.in ?? '' })} onClick={() => onNames(withChoice(names, start.name, thing.match))} data-impact-choice={thing.match}>
                    {t('specs.impact.starts.choose')}
                  </SecondaryButton>
                )}
                <bdi className="min-w-0 font-mono wrap-anywhere">{thing.name}</bdi>
                <span className="text-foreground/70">{whatWord(thing.what, t)}</span>
                {thing.in && <span className="text-foreground/70 wrap-anywhere">{t('specs.codeUses.in', { name: thing.in })}</span>}
                {thing.file && <span className="min-w-0 font-mono"><FileLink url={thing.url} file={thing.file} line={thing.line}>{thing.line === null ? thing.file : `${thing.file}:${thing.line}`}</FileLink></span>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </li>
  )
}

/** Adds a name and has the spec looked at with it. */
export function AddName({ names, busy, onNames }: { names: readonly ImpactName[]; busy: boolean; onNames(names: ImpactName[]): Promise<boolean> }) {
  const { t } = useTranslation()
  const id = useId()
  const [name, setName] = useState('')
  const [fault, setFault] = useState<string | null>(null)
  const field = useRef<HTMLInputElement>(null)
  const full = names.length >= IMPACT_LIMITS.names
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    const words = oneLine(name, CODE_USES_LIMITS.symbolChars)
    const next = words ? withName(names, { name: words }) : null
    setFault(words ? (next ? null : 'specs.impact.starts.there') : 'specs.impact.starts.nameEmpty')
    if (!next) return field.current?.focus()
    if (await onNames(next)) setName(emptied(name))
  }
  return (
    <form onSubmit={(event) => void submit(event)} className="flex min-w-0 max-w-xl flex-col gap-2" data-impact-add-name="">
      <Labelled id={`${id}-name`} label={t('specs.impact.starts.add')} hint={<span className={fault ? 'text-destructive' : ''} role={fault ? 'alert' : undefined}>{full ? t('specs.impact.starts.full', { max: IMPACT_LIMITS.names }) : t(fault ?? 'specs.impact.starts.addHint')}</span>}>
        <div className="flex min-w-0 flex-wrap gap-2">
          <input ref={field} id={`${id}-name`} className={`${FIELD} flex-1 basis-40 font-mono`} value={name} disabled={full} maxLength={CODE_USES_LIMITS.symbolChars} autoCapitalize="off" autoCorrect="off" spellCheck={false} placeholder={t('specs.impact.starts.example')} aria-invalid={fault ? true : undefined} aria-describedby={`${id}-name-hint`} onChange={(event) => { setName(event.target.value); setFault(null) }} data-impact-name-field="" />
          <SecondaryButton type="submit" disabled={busy || full} aria-disabled={busy || full} data-impact-name-add="">{t('specs.impact.starts.addAction')}</SecondaryButton>
        </div>
      </Labelled>
    </form>
  )
}

export interface ImpactStartsProps {
  report: Pick<ImpactReport, 'starts' | 'names' | 'repositories'>
  busy: boolean
  /** Null for people who only read, and in the report of an approval. */
  onNames: ((names: ImpactName[]) => Promise<boolean>) | null
}

export function ImpactStarts({ report, busy, onNames }: ImpactStartsProps) {
  const { t } = useTranslation()
  const id = useId()
  const [all, setAll] = useKeptOpen('impact-starts')
  // what waits for a choice comes first: nothing of it is in the report
  const starts = [...report.starts].sort((a, b) => Number(b.state === 'choose') - Number(a.state === 'choose'))
  const shown = all ? starts : starts.slice(0, LISTED)
  return (
    <section aria-labelledby={`${id}-title`} className="flex min-w-0 flex-col gap-2" data-impact-starts={starts.length}>
      <h2 id={`${id}-title`} className="text-label font-semibold">{t('specs.impact.starts.title')}</h2>
      {starts.length === 0
        ? <HowToStart mayEdit={onNames !== null} />
        : (
            <ul className={SPECS_LIST}>
              {shown.map((start, i) => <StartRow key={`${start.origin}:${start.name}:${start.repository ?? ''}:${start.lines?.from ?? ''}:${i}`} start={start} partly={report.repositories.length > 0} names={report.names} busy={busy} onNames={onNames && ((names) => void onNames(names))} />)}
            </ul>
          )}
      {shown.length < starts.length && <SecondaryButton className="self-start" onClick={() => setAll(true)} data-impact-all-starts="">{t('specs.impact.starts.showAll', { count: starts.length })}</SecondaryButton>}
      {onNames && <AddName names={report.names} busy={busy} onNames={onNames} />}
    </section>
  )
}

/**
 * A spec without links to code: three ways to get a starting point. Before anybody looked nobody knows whether it has
 * one, so then the list only says where the look starts.
 */
export function HowToStart({ mayEdit, isLooked = true }: { mayEdit: boolean; isLooked?: boolean }) {
  const { t } = useTranslation()
  const onlyRead = useContext(OnlyRead)
  return (
    <div className="flex min-w-0 max-w-3xl flex-col gap-1 text-label-sm" data-impact-how-to-start="">
      <p>{t(isLooked ? 'specs.impact.starts.none' : 'specs.impact.starts.before')}</p>
      <ul className="ms-4 list-disc">
        {(mayEdit || !onlyRead) && <li>{t(mayEdit ? 'specs.impact.starts.how.name' : 'specs.impact.starts.how.nameByEditor')}</li>}
        <li>{t('specs.impact.starts.how.files')}</li>
        <li>{t('specs.impact.starts.how.rules')}</li>
      </ul>
    </div>
  )
}
