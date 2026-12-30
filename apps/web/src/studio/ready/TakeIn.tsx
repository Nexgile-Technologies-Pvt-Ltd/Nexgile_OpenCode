/** The second view of "Take from a ready connection": through which connection, what it is called, what goes in and what comes back. */
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { AppSummary } from '@nexgile/agent-connectors/catalogue'
import { givenFields, neededInput, newestOf, type AppActionFacts, type AppFacts } from '@nexgile/agent-spec/apps'
import type { PackageFiles } from '@nexgile/agent-spec/files'
import { idProblem, PACKAGE_LIMITS } from '@nexgile/agent-spec/schema'
import { formatDay, formatNumber } from '../../format'
import { Notice, PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { idOf, idsOf } from '../edit/new-things'
import { CONTROL } from '../form/inputs'
import type { Company } from './company-fields'
import { firstChoice, lacksOwn, ownOf, type OwnChoice } from './own-choice'
import { OwnFields } from './OwnFields'
import { backOf, connectionsOf, type Taken, type TakenAction, type What } from './take'

export type Adding = { kind: 'action'; facts: AppFacts; taken: TakenAction } | { kind: 'start'; facts: AppFacts; taken: Taken }

export interface TakeInProps {
  files: PackageFiles
  company: Company
  facts: AppFacts
  what: What
  /** When somebody has tried it with a real account, and what was not seen to work there. */
  tried: AppSummary['tried']
  problem: string | null
  onAdd(adding: Adding): void
  onClose(): void
  onBack(): void
}

/** Without a line break, so nobody has a connection with this name. */
const NEW = '\n'
/** Enough for most lists, and few enough to be read. */
const USUAL_LIMIT = 100

const LABEL = 'text-label-sm font-medium text-foreground'

export function TakeIn({ files, company, facts, what, tried, problem, onAdd, onClose, onBack }: TakeInProps) {
  const { t } = useTranslation()
  const id = useId()
  const isStart = what.kind === 'start'
  const action = isStart ? undefined : newestOf(facts.actions, what.id)
  const one = action ?? (isStart ? newestOf(facts.starts, what.id) : undefined)
  const part = action?.changes ? 'actions' : 'reads'
  // what starts work belongs to nobody, so an account of a person cannot do it
  const there = connectionsOf(files, what.app).filter(({ access }) => !isStart || access === 'itself')
  const [connection, setConnection] = useState(there[0]?.name ?? NEW)
  const [newName, setNewName] = useState(() => idOf(what.app, 'connections', new Set(idsOf(files, 'connections'))))
  const ways = facts.access.filter((way) => !isStart || way === 'itself')
  const [access, setAccess] = useState<'itself' | 'person'>(ways.includes('itself') ? 'itself' : 'person')
  const isNew = connection === NEW

  const [title, setTitle] = useState(one?.title ?? '')
  const [ownName, setOwnName] = useState<string | null>(null)
  const name = ownName ?? (title.trim() === '' ? '' : idOf(title, part, new Set(idsOf(files, part))))
  // the fields of the company have a place of their own
  const own = action?.own
  const [choice, setChoice] = useState<OwnChoice | null>(own ? firstChoice(own) : null)
  const input = Object.entries(action?.input.properties ?? {}).filter(([field]) => field !== own?.input)
  const needed = new Set(action?.input.required)
  const [takes, setTakes] = useState<ReadonlySet<string>>(needed)
  const companyNeeds = new Set(own && choice ? neededInput(choice.fields, own) : [])
  const chooseOwnFields = (next: OwnChoice) => {
    // what this company needs in a new record is chosen as soon as somebody knows it
    const more = own ? neededInput(next.fields, own).filter((field) => !companyNeeds.has(field)) : []
    if (more.length > 0) setTakes(new Set([...takes, ...more]))
    setChoice(next)
  }
  const given = action ? givenFields(action).filter((field) => field !== own?.output) : []
  const [gives, setGives] = useState<ReadonlySet<string>>(new Set(given))
  const [limit, setLimit] = useState(String(USUAL_LIMIT))
  const [withBack, setWithBack] = useState(true)
  const back = action?.changes && !isNew ? backOf(files, facts, connection, what.id) : action?.undo ? { missing: action.undo } : null

  const [isAsked, setIsAsked] = useState(false)
  const connectionWrong = !isNew ? null : idProblem(newName) ?? (idsOf(files, 'connections').includes(newName) ? t('studio.form.nameTaken', { name: newName }) : null)
  const titleWrong = !isStart && title.trim() === '' ? t('studio.edit.newThing.noTitle') : null
  const nameWrong = isStart || name === '' ? null : idProblem(name) ?? (idsOf(files, part).includes(name) ? t('studio.form.nameTaken', { name }) : null)
  const givesWrong = action && !action.changes && given.length > 0 && gives.size === 0 && !choice?.gives.size ? t('studio.ready.gives.none') : null
  const ownWrong = action && own && choice && lacksOwn(choice, own, action) ? t('studio.ready.own.lacks') : null
  const count = Number(limit)
  const limitWrong = action?.isList && !(Number.isInteger(count) && count >= 1 && count <= PACKAGE_LIMITS.readRows) ? t('studio.ready.limit.wrong', { most: formatNumber(PACKAGE_LIMITS.readRows) }) : null

  const body = useRef<HTMLDivElement>(null)
  useEffect(() => { body.current?.querySelector<HTMLElement>('select, input')?.focus() }, [])
  const add = () => {
    if (connectionWrong ?? titleWrong ?? nameWrong ?? givesWrong ?? ownWrong ?? limitWrong) {
      setIsAsked(true)
      // as soon as it says what is wrong
      requestAnimationFrame(() => {
        const wrong = body.current?.querySelector<HTMLElement>('[aria-invalid="true"], [data-wrong] input')
        wrong?.focus()
        // the sentence stands below the field, and would be behind the buttons of a small phone
        wrong?.scrollIntoView({ block: 'center' })
      })
      return
    }
    const taken: Taken = { ...what, connection: isNew ? newName : connection, isNew: isNew && access }
    onAdd(isStart ? { kind: 'start', facts, taken } : {
      kind: 'action', facts,
      taken: { ...taken, name, title: title.trim(), takes: [...takes], gives: [...gives], withBack, ...(own && choice && { own: ownOf(choice, own, takes) }), ...(action?.isList && { limit: count }) },
    })
  }
  if (!one) return null
  const rights = one.rights.map((right) => right.title)
  const said = (wrong: string | null) => (isAsked ? wrong : null)
  return (
    <SettingsDialog
      name="ready-connections" title={t('studio.ready.take', { title: one.title, system: facts.name })} wide="lg" scrollBody onClose={onClose} onSubmit={add}
      description={
        <>
          <p>{t(isStart ? 'studio.ready.take.start' : action?.changes ? 'studio.ready.take.action' : 'studio.ready.take.read')}</p>
          {rights.length > 0 && <p data-ready-rights="">{t('studio.ready.rights', { list: rights.join(', ') })}</p>}
        </>
      }
      actions={
        <>
          <SecondaryButton onClick={onBack} data-ready-back="">{t('common.back')}</SecondaryButton>
          <SecondaryButton onClick={onClose}>{t('common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" data-ready-add="">{t('studio.ready.add')}</PrimaryButton>
        </>
      }
    >
      <div ref={body} className="flex min-w-0 flex-col gap-4">
        {!tried && <Notice tone="info">{t('studio.ready.notTried', { system: facts.name })}</Notice>}
        {tried?.without?.includes(what.id) && <Notice tone="info">{t('studio.ready.notSeen', { system: facts.name, day: formatDay(tried.on) })}</Notice>}
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${id}-connection`} className={LABEL}>{t('studio.ready.connection')}</label>
          <select id={`${id}-connection`} value={connection} onChange={({ target }) => setConnection(target.value)} aria-describedby={`${id}-connection-hint`} className={`${CONTROL} h-9`} data-ready-connection="">
            {there.map((known) => <option key={known.name} value={known.name}>{known.title === known.name ? known.name : `${known.title} (${known.name})`}</option>)}
            <option value={NEW}>{t('studio.ready.connection.new')}</option>
          </select>
          <p id={`${id}-connection-hint`} className="text-label-sm text-secondary">{t('studio.ready.connection.hint')}</p>
        </div>
        {isNew && (
          <div className="flex min-w-0 flex-col gap-4 border-s border-border ps-3">
            <TextField
              id={`${id}-new`} label={t('studio.ready.connection.name')} dir="ltr" value={newName} autoComplete="off" autoCapitalize="none" spellCheck={false} onChange={({ target }) => setNewName(target.value)}
              hint={t('studio.ready.connection.name.hint')} error={newName === '' ? said(connectionWrong) : connectionWrong} data-ready-connection-name=""
            />
            {ways.length > 1 && (
              <div className="flex min-w-0 flex-col gap-1.5">
                <label htmlFor={`${id}-access`} className={LABEL}>{t('studio.ready.access')}</label>
                <select id={`${id}-access`} value={access} onChange={({ target }) => setAccess(target.value as typeof access)} className={`${CONTROL} h-9`} data-ready-access="">
                  <option value="itself">{t('studio.ready.access.itself')}</option>
                  <option value="person">{t('studio.ready.access.person')}</option>
                </select>
              </div>
            )}
          </div>
        )}
        {action && (
          <>
            <TextField id={`${id}-title`} label={t('studio.edit.newThing.title')} dir="auto" value={title} maxLength={PACKAGE_LIMITS.title} autoComplete="off" onChange={({ target }) => setTitle(target.value)} error={said(titleWrong)} data-ready-title="" />
            <TextField
              id={`${id}-name`} label={t('studio.canvas.row.id')} dir="ltr" value={name} autoComplete="off" autoCapitalize="none" spellCheck={false} onChange={({ target }) => setOwnName(target.value)}
              hint={t('studio.edit.newThing.nameHint')} error={nameWrong} data-ready-name=""
            />
            <Fields title={t('studio.ready.takes')} hint={t('studio.ready.takes.hint')} fields={input} chosen={takes} needed={needed} companyNeeds={companyNeeds} onChange={setTakes} name="takes" />
            {action.isList && (
              <TextField
                id={`${id}-limit`} label={t('studio.ready.limit')} inputMode="numeric" value={limit} autoComplete="off" onChange={({ target }) => setLimit(target.value.trim())} error={limit === '' ? said(limitWrong) : limitWrong} className="w-32" data-ready-limit=""
              />
            )}
            <Fields title={t('studio.ready.gives')} hint={t('studio.ready.gives.hint')} fields={fieldsOf(action).filter(([field]) => field !== own?.output)} chosen={gives} onChange={setGives} name="gives" problem={said(givesWrong)} />
            {own && choice && <OwnFields company={company} app={what.app} system={facts.name} action={action} own={own} choice={choice} onChange={chooseOwnFields} takes={takes} problem={said(ownWrong)} />}
            {back && 'missing' in back && (
              <label className="flex items-start gap-2 text-label-sm" data-ready-back-too="">
                <input type="checkbox" checked={withBack} onChange={({ target }) => setWithBack(target.checked)} className="mt-0.5 size-4 shrink-0 accent-[var(--accent-solid)]" />
                <span className="min-w-0 wrap-anywhere">{t('studio.ready.back', { title: newestOf(facts.actions, back.missing)?.title ?? back.missing })}</span>
              </label>
            )}
            {action.changes && action.undo === null && <p className="text-label-sm text-secondary" data-ready-final="">{t('studio.ready.final')}</p>}
          </>
        )}
        <p role="alert" dir="auto" className="text-label-sm text-destructive wrap-anywhere empty:hidden">{problem ?? ''}</p>
      </div>
    </SettingsDialog>
  )
}

type Field = [name: string, shape: { title?: string }]
function fieldsOf({ output }: AppActionFacts): Field[] {
  const entry = output.type === 'array' ? output.items : output
  return entry.type === 'object' ? Object.entries(entry.properties) : []
}

interface FieldsProps {
  title: string
  hint: string
  fields: readonly Field[]
  chosen: ReadonlySet<string>
  /** The system cannot do it without them. */
  needed?: ReadonlySet<string>
  /** This company needs them in a new record. The person may still leave them out. */
  companyNeeds?: ReadonlySet<string>
  onChange(chosen: ReadonlySet<string>): void
  name: string
  problem?: string | null
}
function Fields({ title, hint, fields, chosen, needed, companyNeeds, onChange, name, problem = null }: FieldsProps) {
  const { t } = useTranslation()
  const id = useId()
  if (fields.length === 0) return null
  return (
    <fieldset aria-describedby={`${id}-hint${problem === null ? '' : ` ${id}-problem`}`} className="flex min-w-0 flex-col gap-1.5" data-ready-fields={name} data-wrong={problem === null ? undefined : ''}>
      <legend className={`${LABEL} mb-1.5`}>{title}</legend>
      <p id={`${id}-hint`} className="text-label-sm text-secondary">{hint}</p>
      <div className="grid min-w-0 gap-x-4 gap-y-1 sm:grid-cols-2">
        {fields.map(([field, { title: words }]) => {
          const isNeeded = needed?.has(field) === true
          return (
            <label key={field} className="flex min-h-7 min-w-0 items-start gap-2 text-label-sm">
              <input
                type="checkbox" checked={isNeeded || chosen.has(field)} disabled={isNeeded} value={field} className="mt-0.5 size-4 shrink-0 accent-[var(--accent-solid)]"
                onChange={({ target }) => onChange(new Set(target.checked ? [...chosen, field] : [...chosen].filter((one) => one !== field)))}
              />
              <span className="min-w-0 wrap-anywhere">{words ?? field}{(isNeeded || companyNeeds?.has(field)) && <span className="text-secondary"> {t('studio.ready.needed')}</span>}</span>
            </label>
          )
        })}
      </div>
      {problem !== null && <p id={`${id}-problem`} role="alert" className="text-label-sm text-destructive">{problem}</p>}
    </fieldset>
  )
}
