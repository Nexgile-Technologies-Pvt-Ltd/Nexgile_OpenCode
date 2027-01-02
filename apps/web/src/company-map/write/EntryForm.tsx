/**
 * The form of an entry of the company map (CMP-4), for a new one and for a change: what it is called and means in the words of a person, the fields of
 * its kind with what the map has to choose from, and below them what the entry says now, in plain words, and what the checks say. Nobody has to write
 * YAML here, and whoever wants to can.
 */
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { unreadableBecause, valueOfFile, bytesOfDraft } from '@nexgile/agent-spec/files'
import { formAt } from '@nexgile/agent-spec/forms'
import type { GroupsOn, NewPartsGroup } from '@nexgile/agent-spec/new-parts'
import type { Json, StepPath } from '@nexgile/agent-spec/schema'
import { written } from '@nexgile/agent-spec/signs'
import type { CompanyMapKind, StudioAsked } from '@nexgile/platform-client'
import { saysHalfDate } from '@nexgile/ui/half-dates'
import { formatList } from '../../format'
import { useLate } from '../../shell/late-code'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { FieldForm } from '../../studio/form/FieldForm'
import { SECTION_TITLE } from '../../studio/layout'
import { fieldLabel, placeInText, rowsOf } from '../../studio/ontology/entry-words'
import { kindWord } from '../../studio/ontology/entry-name'
import { CheckLines } from '../../studio/ontology/EntryView'
import type { MapCalls } from '../../studio/ontology/map-calls'
import type { MapEntry } from '../../studio/ontology/map-entry'
import { useMapText } from '../../studio/ontology/map-text'
import { FIELD, LABEL } from '../../studio/ontology/parts'
import { keyText } from '../../studio/ontology/place'
import { cleaned, fieldsOf, INPUT, Labelled, TEXT_BUTTON, textOf, withField, type Fields } from '../../studio/ontology/questions/form-parts'
import { NumberFields } from '../../studio/ontology/questions/NumberFields'
import { Sentences } from '../EntryCard'
import { fieldsOfOthers, namedIn, plainOf } from '../plain'
import { ruleCode } from '../rule-code'
import type { CompanyFilters } from '../place'
import { problemWords, valueAt } from '../problem-words'
import { fieldsIn, useRead } from '../read'
import { useSourceName } from '../sources'
import { MatchFields } from '../matches/MatchFields'
import type { Both } from './both'
import { EntryCombo, EntryPicker } from './EntryPicker'
import { dataFieldsOf } from './data-fields'
import { DataFields } from './DataFields'
import { LinkFields } from './LinkFields'
import { ObjectFields } from './ObjectFields'
import { fromTable, withSource } from './new'
import { draftOf, fileOfText, kindOfPart, withValue } from './package'
import { casesOf } from './rule-cases'
import { RuleFields } from './RuleFields'
import { SourceField } from './SourceField'
import { ThingFields } from './ThingFields'
import { useTry, type TryIt } from './use-try'
import { WordFields } from './WordFields'

/** These stand at the top or at the end of every form, and who is responsible is a decision of its own. `company_map` says of an entry of a project that it is a copy from here. */
const AROUND: ReadonlySet<string> = new Set(['id', 'title', 'description', 'valid', 'owner', 'state', 'source', 'approved', 'company_map'])
/** The fields that came to the format with the questions and with this map. Nobody has to turn them on for a map. */
const ITS_GROUPS: GroupsOn = new Set<NewPartsGroup>(['dat', 'map'])
const DRAWN: Readonly<Partial<Record<CompanyMapKind, ReadonlySet<string>>>> = {
  number: new Set(['object', 'thing', 'formula', 'where', 'unit', 'day', 'also', 'known']), link: new Set(['from', 'to', 'many', 'when', 'inside', 'missing']), thing: new Set(['in', 'leading', 'leads']), word: new Set(['also', 'avoid', 'language', 'stands_for', 'business_year', 'working_days']),
  match: new Set(['from', 'to', 'compare', 'sure', 'look']),
}
const OF_TABLE: ReadonlySet<string> = new Set(['table', 'key', 'fields', 'questions'])
/** As long as a rule says no more than its cases do. Whoever adds a calculation or a person who decides goes on with the form of the format. */
const OF_CASES: ReadonlySet<string> = new Set(['input', 'output', 'table'])
const NONE: ReadonlySet<string> = new Set()
/** What is missing and what is not in the map stands above, in words. */
const SAID_ABOVE: ReadonlySet<string> = new Set(['complete', 'names'])
const NOT_TRIED: ReadonlySet<string> = new Set(['id', 'owner', 'source', 'state'])
/** What nobody has to press "+" for. */
const OPENED: Readonly<Partial<Record<CompanyMapKind, readonly string[]>>> = {
  object: ['table', 'fields', 'key'], example: ['question', 'query', 'also'], rule: ['input', 'output'], read: ['object', 'connection', 'input', 'output'], action: ['object', 'connection', 'effect', 'approval', 'limit'],
}
/** What the format says about these fields is about the files of a package, and a company has none. */
const EXPLAINED: Readonly<Partial<Record<CompanyMapKind, Readonly<Record<string, string>>>>> = {
  read: { connection: 'companyMap.write.explain.connection' }, action: { connection: 'companyMap.write.explain.connection', 'check.read': 'companyMap.write.explain.read' }, example: { query: 'companyMap.write.explain.query' },
}

export interface Writing { content: Record<string, unknown>; text: string | null }

export interface EntryFormProps {
  kind: CompanyMapKind
  /** Null for an entry that is not in the map yet. */
  id: string | null
  /** What the form begins with. */
  was: Fields
  /** What the person wrote before and did not send. */
  first: Writing | null
  /** What the entries are called that it names already. */
  names: MapEntry['names']
  /** The keys of the sources that the map knows, to choose from while somebody types. */
  sources: readonly string[]
  busy: boolean
  calls: Pick<MapCalls<CompanyFilters>, 'get' | 'list'>
  tryIt: TryIt
  /** The field that the person came for. */
  about?: { field: string | null } | null
  /** The entry says something else than when they began to write. */
  isOlder?: boolean
  /** What somebody else changed in it since then, which stands in the form beside what this person wrote. */
  meanwhile?: Pick<Both, 'theirs' | 'both'> | null
  /** The person is alone, and so may approve what they wrote. */
  mayApprove: boolean
  /** Of an object: the source whose table it is, by its key. */
  source: string
  /** Null: the entry is in the map already, and comes from where it comes from. */
  onSource: ((key: string) => void) | null
  /** What stands below the fields of a new entry: who is responsible, and the part of the company. */
  children?: ReactNode
  /** What the service said to the last press. */
  problem?: ReactNode
  /** Where nothing is saved with the press yet: what the button says, and what comes of it. */
  words?: { save: string; then: string }
  /** Null: nothing is written. */
  onWrite(writing: Writing | null): void
  onSave(content: Record<string, unknown>, approve: boolean): void
  onCancel(): void
}

/** Where a field is written, such as `questions.time_zone` or `fields.total`: its own place, or else the part that it belongs to. */
function placeOf(root: HTMLElement, field: string): HTMLElement | null {
  const [name = '', part = ''] = field.split('.').map((one) => CSS.escape(one))
  const places = [`[data-field="${CSS.escape(field)}"]`, ...(name === 'fields' && part !== '' ? [`[data-change-column="${part}"]`] : []), `[data-change-group="${name}"], [data-field="${name}"], [data-write="${name}"]`]
  return places.reduce<HTMLElement | null>((found, place) => found ?? root.querySelector<HTMLElement>(place), null)
}

export function EntryForm({ kind, id, was, first, names, sources, busy, calls, tryIt, about = null, isOlder = false, meanwhile = null, mayApprove, source, onSource, children, problem, words, onWrite, onSave, onCancel }: EntryFormProps) {
  const t = useMapText()
  const place = useId()
  const form = useRef<HTMLFormElement>(null)
  const [{ content, text }, setWriting] = useState<Writing>(() => first ?? { content: { ...was }, text: null })
  const [picked, setPicked] = useState<MapEntry['names']>([])
  const [unread, setUnread] = useState<string[]>([])
  const [lacks, setLacks] = useState(false)
  // what the map does not have is not asked for
  const notThere = new Set(names.filter(({ state }) => state === null).map(keyText))
  // a lookup and an action offer the fields of their object, and an action those that the lookup gives which checks it
  const itsObject = kind === 'read' || kind === 'action' ? textOf(content.object) : ''
  const itsCheck = kind === 'action' ? textOf(fieldsOf(content.check).read) : ''
  const objects = useRead(calls, [...(itsObject === '' ? fieldsOfOthers(kind, content, names) : [`object/${itsObject}`]), ...(itsCheck === '' ? [] : [`read/${itsCheck}`])].filter((key) => !notThere.has(key)))
  const nameOf = useSourceName()
  const named = useMemo(() => namedIn({ names: [...names, ...picked] }, objects, nameOf), [names, picked, objects, nameOf])
  const cases = useLate(ruleCode, kind === 'rule')
  const sentences = useMemo(() => (text === null ? plainOf(t, { kind, id: id ?? '', title: textOf(content.title) || t('companyMap.write.it'), content }, named) : []), [t, kind, id, content, named, text, cases]) // eslint-disable-line react-hooks/exhaustive-deps -- `plainOf` says more of a rule once its words are there
  const draft = useMemo(() => draftOf(kind, id, content, objects), [kind, id, content, objects])
  // a kind without files in a package is a form as soon as this page draws its fields
  const hasForm = draft !== null || DRAWN[kind] !== undefined
  const isAsBefore = text === null && JSON.stringify(content) === JSON.stringify(was)
  // a new object says beside its fields in which source its table lies, and what is tried is that the table is there
  const from = id === null ? fromTable(kind, content, source) : null
  const tried = useTry(tryIt, kind, id, text === null && !isAsBefore ? { ...cleaned(content), ...(from && { source: from }) } : null)
  // a new entry gets its id from its name, and the rest stands in the form below, which nobody tries
  const answer = tried !== null && typeof tried !== 'string' ? tried : null
  const problems = answer ? answer.tried.problems.filter(({ path: [first] }) => id !== null || first === undefined || !NOT_TRIED.has(first)) : []
  const checks = answer ? answer.tried.checks.filter(({ name }) => !SAID_ABOVE.has(name)) : []

  const write = (said: Writing) => {
    const next = said.text === null ? { ...said, content: withSource(kind, content, said.content) } : said
    setWriting(next)
    setLacks(false)
    onWrite(next.text === null && JSON.stringify(next.content) === JSON.stringify(was) ? null : next)
  }
  const change = (next: Fields) => write({ content: { ...next }, text: null })
  const set = (name: string, value: unknown) => change(withField(content, name, value))

  // --- The fields of its kind ---------------------------------------------------------------------------------------------------------------
  /** Somebody wants to write each field of a table by themselves, with its type. */
  const [isByHand, setIsByHand] = useState(false)
  const isTable = kind === 'object' && !isByHand
  const isCases = kind === 'rule' && casesOf(content) !== null
  const isCall = kind === 'read' || kind === 'action'
  const lines = isCall ? (['input', 'output'] as const).filter((side) => dataFieldsOf(content[side]) !== null) : []
  const drawn: ReadonlySet<string> = isTable ? OF_TABLE : isCases ? OF_CASES : isCall ? new Set(lines) : (DRAWN[kind] ?? NONE)
  // amounts are changed with a table of rates only in a number over a thing
  const hasNoRates = kind === 'number' && textOf(content.thing) === '' && content.rates === undefined
  const isHidden = (path: StepPath) => path.length === 1 && (AROUND.has(String(path[0])) || drawn.has(String(path[0])) || (hasNoRates && path[0] === 'rates'))
  const field = draft && formAt(draft.files, draft.file)
  const asField = field && field.input.kind === 'group' && field.input.fields.some((one) => !isHidden(one.path)) ? field : null
  const counted = textOf(content.thing) !== '' ? { kind: 'thing' as const, id: textOf(content.thing) } : textOf(content.object) !== '' ? { kind: 'object' as const, id: textOf(content.object) } : null
  const ofKind = (
    <>
      {kind === 'number' && (
        <NumberFields
          content={content} disabled={busy} asked={NO_TABLES} fields={counted !== null && objects.has(`${counted.kind}/${counted.id}`) ? fieldsIn(objects, counted.kind, counted.id) : null} onChange={change}
          table={<div data-change-group="object"><EntryPicker name="object" label={t('companyMap.write.number.object')} hint={t('companyMap.write.number.objectHint')} kinds={['object', 'thing']} value={counted} title={counted && named.titleOf(counted)} calls={calls} disabled={busy} onChange={(key, title) => { pick(key, title); change(withField(withField(content, 'thing', key?.kind === 'thing' ? key.id : undefined), 'object', key?.kind === 'thing' ? undefined : (key?.id ?? ''))) }} /></div>}
        />
      )}
      {kind === 'thing' && <ThingFields content={content} disabled={busy} calls={calls} named={named} read={objects} onPick={pick} onChange={change} />}
      {kind === 'word' && <WordFields content={content} disabled={busy} calls={calls} named={named} onPick={pick} onChange={change} />}
      {kind === 'link' && <LinkFields content={content} disabled={busy} calls={calls} named={named} objects={objects} onPick={(key, title) => pick(key, title)} onChange={change} />}
      {kind === 'match' && <MatchFields content={content} disabled={busy} calls={calls} named={named} read={objects} onPick={pick} onChange={change} />}
      {isTable && <ObjectFields content={content} source={source} onSource={onSource} keys={sources} disabled={busy} aboutColumn={about?.field?.startsWith('fields.') ? about.field.split('.')[1]! : null} onChange={change} />}
      {isCases && <RuleFields content={content} isNew={id === null} disabled={busy} onChange={change} />}
      {lines.map((side) => (
        <DataFields
          key={side} content={content} side={side} isNew={id === null} showsNames disabled={busy} onChange={change}
          label={t(`companyMap.write.call.${side}`)} hint={t(`companyMap.write.call.${side}Hint`)} add={t(`companyMap.write.call.${side}Add`)}
        />
      ))}
      {kind === 'object' && <button type="button" disabled={busy} onClick={() => setIsByHand(!isByHand)} className={TEXT_BUTTON} data-by-hand={isByHand ? 'yes' : 'no'}>{t(isByHand ? 'companyMap.write.object.byTable' : 'companyMap.write.object.byHand')}</button>}
      {asField && draft && (
        <FieldForm
          key={text === null ? 'form' : 'text'} field={asField} title={textOf(content.title)} files={draft.files} file={draft.file} part={draft.part} disabled={busy} asTyped opened={OPENED[kind] ?? []} groupsOn={ITS_GROUPS} isHidden={isHidden}
          onSet={(path, value: Json | undefined) => { const next = withValue(draft, path, value); if (next === null) return false; change(next); return true }}
          calls={({ path }) => (path.length === 1 ? fieldLabel(t, kind, String(path[0])) : null)}
          explains={({ path }) => { const said = EXPLAINED[kind]?.[path.join('.')]; return said === undefined ? null : t(said) }}
          named={([of], { id: fieldId, label, describedBy, isWrong, disabled }, name, set) => {
            const its = of && of.before === '' ? kindOfPart(of.part) : null
            if (its) {
              const key = name === '' ? null : { kind: its, id: name }
              return <div className="flex min-w-0 flex-col gap-1" data-entry-picker={its}><EntryCombo id={fieldId} label={label ?? kindWord(t, its)} describedBy={describedBy} isWrong={isWrong} kinds={[its]} value={key} title={key && named.titleOf(key)} calls={calls} disabled={disabled === true} onChange={(chosen, title) => { pick(chosen, title); set(chosen?.id) }} /></div>
            }
            if (of?.part !== 'connections') return null
            return (
              <SourceField id={fieldId} name="connection" label={label} describedBy={describedBy} isWrong={isWrong} disabled={disabled} value={name} keys={sources} onChange={(key) => set(key || undefined)} />
            )
          }}
          problemAt={(path) => { const [found, value] = [problems.find((one) => one.path.join('.') === path.join('.')), valueAt(content, path)]; return !found ? null : value === undefined || value === '' ? t('companyMap.write.stillMissing') : `${written(found.message)}${placeInText(t, found.at)}` }}
        />
      )}
    </>
  )
  function pick(key: { kind: MapEntry['kind']; id: string } | null, title: string) {
    if (key) setPicked((all) => [...all.filter((one) => one.kind !== key.kind || one.id !== key.id), { ...key, title, state: null }])
  }

  // --- As text ------------------------------------------------------------------------------------------------------------------------------
  const file = fileOfText(kind)
  const isText = text !== null || !hasForm
  const shownText = text ?? new TextDecoder().decode(bytesOfDraft(file, content))
  const read = (): Record<string, unknown> | null => {
    if (!isText) return content
    const bytes = new TextEncoder().encode(shownText)
    const found = unreadableBecause(file, bytes).map(({ message, line }) => (line === undefined ? message : t('studio.map.change.line', { line, message })))
    const value = found.length > 0 ? undefined : valueOfFile(file, bytes)
    if (found.length === 0 && (typeof value !== 'object' || value === null || Array.isArray(value))) found.push(t('studio.map.change.noFields'))
    setUnread(found)
    if (found.length > 0) return null
    const { source: _source, state: _state, approved: _approved, id: _id, ...said } = value as Record<string, unknown>
    return id === null ? said : { id, ...said }
  }

  // Whoever opens a form begins with its first field, and whoever came for one field there, as soon as it can be used: what can be chosen in it may still be read.
  // A form that is there again after a reload leaves the focus to the entry
  const reached = useRef<typeof about | 'back' | undefined>(first !== null ? 'back' : undefined)
  useEffect(() => {
    const root = form.current
    if (!root || reached.current === 'back' || reached.current === about) return
    const begins = root.querySelector<HTMLElement>('input, textarea')
    const wanted = about?.field ? placeOf(root, about.field) : begins
    const target = wanted?.matches('input, textarea, select') ? wanted : wanted?.querySelector<HTMLElement>('input, textarea, select, button')
    const isSomewhere = root.contains(document.activeElement) && document.activeElement !== begins
    if (target && !isSomewhere && !target.matches(':disabled')) {
      target.focus()
      if (target !== begins) target.scrollIntoView({ block: 'center' })
    } else if (!isSomewhere) return begins?.focus()
    reached.current = about
  })

  const save = (approve: boolean) => {
    // "Save and approve" does not send the form, which would ask by itself
    if (busy || saysHalfDate(form.current)) return
    const next = read()
    if (next === null) return
    if (textOf(next.title).trim() === '') {
      setLacks(true)
      form.current?.querySelector<HTMLElement>('[data-write="title"], [data-write="text"]')?.focus()
      return
    }
    // a field that cannot be read says so beside it
    const wrong = form.current?.querySelector<HTMLElement>('[data-amount-read="wrong"]')?.parentElement?.querySelector<HTMLElement>('input')
    if (wrong) return wrong.focus()
    onSave(cleaned(withSource(kind, content, next)), approve)
  }
  const valid = fieldsOf(content.valid)
  const setDay = (name: 'from' | 'until', day: string) => {
    const next = { ...valid, [name]: day || (name === 'until' ? null : undefined) }
    set('valid', textOf(next.from) === '' && textOf(next.until) === '' ? undefined : { ...next, until: next.until ?? null })
  }
  return (
    <form ref={form} noValidate onInput={() => { if (reached.current !== 'back') reached.current = about }} onSubmit={(event) => { event.preventDefault(); save(false) }} aria-label={t(id === null ? 'companyMap.write.titleNew' : 'studio.map.change.title')} className="flex min-w-0 flex-col gap-4" data-write-entry={isText ? 'text' : 'form'} data-write-kind={kind}>
      {id !== null && !words && <h3 className={SECTION_TITLE}>{t('studio.map.change.title')}</h3>}
      {isOlder && meanwhile === null && <Notice tone="info"><p data-written-before="">{t('studio.map.change.olderText')}</p></Notice>}
      {meanwhile !== null && meanwhile.theirs.length + meanwhile.both.length > 0 && (
        <Notice tone="info">
          <div className="flex min-w-0 flex-col gap-1 wrap-anywhere" data-written-meanwhile="">
            {meanwhile.theirs.length > 0 && <p data-only-theirs="">{t('companyMap.write.meanwhile.theirs', { fields: formatList(meanwhile.theirs.map((name) => fieldLabel(t, kind, name))) })}</p>}
            {meanwhile.both.length > 0 && <p data-of-both="">{t('companyMap.write.meanwhile.both', { fields: formatList(meanwhile.both.map(({ name }) => fieldLabel(t, kind, name))) })}</p>}
            {meanwhile.both.some(({ wrote }) => wrote !== null) && (
              <ul className="flex min-w-0 list-disc flex-col ps-5">
                {meanwhile.both.map(({ name, wrote }) => wrote !== null && <li key={name}>{t('companyMap.write.meanwhile.wrote', { field: fieldLabel(t, kind, name), value: wrote })}</li>)}
              </ul>
            )}
          </div>
        </Notice>
      )}
      {isText ? (
        <Labelled label={t('studio.map.change.text')}>
          {(ids) => <textarea {...ids} dir="ltr" spellCheck={false} rows={18} value={shownText} disabled={busy} aria-invalid={unread.length > 0 || undefined} onChange={({ target }) => { setUnread([]); write({ content, text: target.value }) }} className={`${FIELD} py-1.5 font-mono text-label-sm`} data-write="text" />}
        </Labelled>
      ) : (
        <>
          <Labelled label={t('companyMap.write.title')} hint={t(`companyMap.write.titleHint.${kind}`)}>
            {(ids) => <input {...ids} type="text" dir="auto" maxLength={200} value={textOf(content.title)} disabled={busy} aria-required="true" aria-invalid={lacks || undefined} onChange={({ target }) => set('title', target.value)} className={INPUT} data-write="title" />}
          </Labelled>
          <Labelled label={t('companyMap.write.description')} hint={t('companyMap.write.descriptionHint')}>
            {(ids) => <textarea {...ids} dir="auto" rows={2} maxLength={4_000} value={textOf(content.description)} disabled={busy} onChange={({ target }) => set('description', target.value || undefined)} className={`${FIELD} py-1.5`} data-write="description" />}
          </Labelled>
          {ofKind}
          <details className="min-w-0" open={about?.field?.startsWith('valid') || undefined} data-write="valid">
            <summary className="w-fit cursor-pointer rounded-sm text-label-sm font-medium text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">{t('companyMap.write.valid')}{content.valid !== undefined && <span className="ms-2 font-normal text-secondary">{rowsOf(t, kind, { valid: content.valid }).flatMap(({ lines }) => lines).join(' ')}</span>}</summary>
            <div className="mt-2 grid min-w-0 gap-4 sm:grid-cols-2">
              <Labelled label={t('studio.map.change.from')}>{(ids) => <input {...ids} type="date" value={textOf(valid.from)} disabled={busy} onChange={({ target }) => setDay('from', target.value)} className={INPUT} />}</Labelled>
              <Labelled label={t('studio.map.change.until')} hint={t('studio.map.change.untilHint')}>{(ids) => <input {...ids} type="date" value={textOf(valid.until)} disabled={busy} onChange={({ target }) => setDay('until', target.value)} className={INPUT} />}</Labelled>
            </div>
          </details>
        </>
      )}
      {unread.length > 0 && <Notice>{unread.map((one, index) => <p key={index} dir="auto">{one}</p>)}</Notice>}
      {children}
      {!isText && !isAsBefore && (
        <section aria-labelledby={`${place}-says`} className="flex min-w-0 flex-col gap-2 rounded-md border border-border bg-sunken p-3 text-label-sm" data-write-says="">
          <h3 id={`${place}-says`} className={LABEL}>{t('companyMap.write.says')}</h3>
          {sentences.length > 0 ? <div className="min-w-0" data-write-plain=""><Sentences kind={kind} of={sentences} /></div> : <p className="text-secondary">{t('companyMap.write.saysNothing')}</p>}
          <div role="status" aria-busy={tried === null || answer?.isOld || undefined} className="flex min-w-0 flex-col gap-2" data-write-tried={tried === null ? 'trying' : typeof tried === 'string' ? tried : problems.length}>
            {tried === null ? <p className="text-secondary">{t('companyMap.write.trying')}</p> : typeof tried === 'string' ? <p>{t(tried === 'later' ? 'companyMap.write.triedLater' : 'companyMap.write.notTried')}</p> : (
              <>
                {problems.length > 0 && (
                  <>
                    <p className="font-medium">{t('companyMap.write.problems', { count: problems.length })}</p>
                    <ul role="list" className="flex list-disc flex-col gap-1 ps-5">
                      {problems.map(({ path, message, at }, index) => <li key={index} dir="auto" className="wrap-anywhere" data-write-problem={path.join('.')}>{problemWords(t, kind, content, { path, message, at })}</li>)}
                    </ul>
                  </>
                )}
                {problems.length === 0 && !checks.some(({ outcome }) => outcome === 'failed') && <p>{t('companyMap.write.fits')}</p>}
                {checks.length > 0 && <CheckLines results={checks} />}
              </>
            )}
          </div>
        </section>
      )}
      <div role="alert">{lacks && <Notice>{t('companyMap.write.lacksTitle')}</Notice>}</div>
      {problem}
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <PrimaryButton type="submit" disabled={busy} data-write-save="draft">{words?.save ?? t('companyMap.write.save')}</PrimaryButton>
        {mayApprove && <SecondaryButton disabled={busy} onClick={() => save(true)} data-write-save="approve">{t('studio.map.change.saveApprove')}</SecondaryButton>}
        <SecondaryButton disabled={busy} onClick={onCancel} data-write-cancel="">{t('common.cancel')}</SecondaryButton>
        {hasForm && (
          <button
            type="button" disabled={busy} className={`${TEXT_BUTTON} ms-auto`} data-write-as={isText ? 'form' : 'text'}
            onClick={() => {
              if (!isText) return write({ content, text: shownText })
              const next = read()
              if (next) write({ content: next, text: null })
            }}
          >{t(isText ? 'studio.map.change.asForm' : 'studio.map.change.asText')}</button>
        )}
      </div>
      <p className="text-label-sm text-secondary">{words?.then ?? t(mayApprove ? 'companyMap.write.thenAlone' : 'companyMap.write.then')}</p>
    </form>
  )
}

/** The tables to choose from are searched in the map, not listed. */
const NO_TABLES: Pick<StudioAsked, 'tables'> = { tables: [] }
