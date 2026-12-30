/** The actions and starts of a system as a list, and the chosen one in full: its fields, its limits, what a second request does, and an example. */
import { CatalogueSearch } from '@nexgile/agent-connectors/search'
import { type ShownExample, type ShownExamples, loadExamples, summaryOf } from '@nexgile/agent-connectors/late'
import { type ActionDescription, type AppDescription, isList, leavesRecord, rightsOf, type StartDescription } from '@nexgile/agent-connectors/schema'
import { isForPeopleOnly } from '@nexgile/agent-connectors/rights'
import type { DataSchema } from '@nexgile/agent-spec/schema'
import { type ComponentType, type ReactNode, useMemo, useRef, useState } from 'react'
import { withLateTexts } from '../../i18n/index.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { CopyText } from '../../ui/CopyText.tsx'
import { FIELD } from '../../ui/field.ts'
import { Link } from '../../ui/Link.tsx'
import { visible } from '../../ui/outside.ts'
import { Pill } from '../../ui/Pill.tsx'
import { useFocusAfterDrawing } from '../../ui/use-focus.ts'
import { useHeard } from '../../ui/Voice.tsx'
import { systemPath } from '../address.ts'
import { linesOf } from '../fields.ts'
import { Right } from '../parts.tsx'
import { askedBefore, isAllowed, type PackageUse } from '../state.ts'
import type { TryItProps } from '../tries/TryIt.tsx'
import { Lacks } from './Lacks.tsx'
import type { OfSystemProps } from './SystemPage.tsx'

/** With fewer, everybody sees all of them at once. */
const MANY = 8
type Chosen = { kind: 'action'; id: string; one: ActionDescription } | { kind: 'start'; id: string; one: StartDescription }

export function Actions(props: OfSystemProps) {
  const { area, chosen } = props
  return chosen === null ? <Listed {...props} uses={[]} /> : <WithUses {...props} area={area} chosen={chosen} />
}

function WithUses(props: OfSystemProps & { chosen: NonNullable<OfSystemProps['chosen']> }) {
  const known = useAnswer('connections.uses', { params: { area: props.area.id, connection: props.chosen.name } })
  return <Listed {...props} uses={known.data?.packages ?? null} />
}

/** `uses`: null as long as nobody knows. */
function Listed({ area, app, connections, chosen: connection, uses, known, timeZone, isForTests }: OfSystemProps & { uses: readonly PackageUse[] | null }) {
  const { t, language } = useTexts()
  const { address } = useConsole()
  const [text, setText] = useState('')
  const search = useMemo(() => new CatalogueSearch([summaryOf(app)]), [app])
  const found = text.trim() === '' ? null : new Set(search.find(text, { most: Infinity }).map(({ kind, id }) => `${kind}/${id}`))
  const [kind, setKind] = useState<Kind>('all')
  const [part, setPart] = useState('')
  const [actions, starts] = [Object.entries(app.actions), Object.entries(app.starts ?? {})]
  const now = Date.now()
  const isShown = (kind: string, id: string): boolean => found === null || found.has(`${kind}/${id}`)
  const shown = actions.filter(([id, one]) => isShown('action', id) && IS_OF[kind](one, now) && (part === '' || one.part === part))
  // a start is no action, so it stands there only when nobody asked for a kind of action
  const begins = kind === 'all' ? starts.filter(([id, one]) => isShown('start', id) && (part === '' || one.part === part)) : []
  const kinds = KINDS.filter((one) => one === 'all' || actions.some(([, action]) => IS_OF[one](action, now)))
  const isNothing = shown.length + begins.length === 0
  useHeard(() => (isNothing ? t('connections.actions.find.none') : ''), { when: isNothing })

  const query = address.query()
  const open = openIn(app, query)
  const heading = useRef<HTMLHeadingElement>(null)
  const focusOn = useFocusAfterDrawing()
  const linkTo = (kind: 'action' | 'start', id: string) => ({
    to: systemPath(area.id, app.id, { connection: query.get('connection'), [kind]: id }),
    'aria-current': open?.kind === kind && open.id === id ? ('true' as const) : undefined,
    // on a phone it stands far below the list
    onClick: () => focusOn(() => heading.current),
    className: 'font-medium break-words underline-offset-2 hover:underline aria-[current]:text-accent',
  })
  const allows = connection?.ready.allows
  const missing = new Set(connection?.ready.lacks?.rights.map(({ right }) => right))
  const mayTry = connection !== null && area.roles.some((role) => TRYING.includes(role))
  const isTried = mayTry && isForTests && connection.test === true
  return (
    <div className="flex flex-col items-start gap-6 xl:flex-row">
      <div className="w-full min-w-0 grow space-y-6">
        {actions.length + starts.length > MANY && (
          <div className="flex flex-wrap items-end gap-3">
            <label className="block w-full text-label sm:w-72">
              <span className="mb-1 block text-secondary">{t('connections.actions.find')}</span>
              <input type="search" value={text} maxLength={200} onChange={(event) => setText(event.target.value)} className={FIELD} />
            </label>
            {app.parts && (
              <label className="block w-full text-label sm:w-60">
                <span className="mb-1 block text-secondary">{t('connections.actions.part')}</span>
                <select value={part} onChange={(event) => setPart(event.target.value)} className={FIELD}>
                  <option value="">{t('connections.actions.part.all')}</option>
                  {Object.entries(app.parts).map(([id, title]) => (
                    <option key={id} value={id}>
                      {title[language]}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {kinds.length > 2 && (
              <div role="group" aria-label={t('connections.actions.show')} className="flex flex-wrap gap-2">
                {kinds.map((one) => (
                  <Button key={one} aria-pressed={kind === one} onClick={() => setKind(one)} className="rounded-2xl! aria-pressed:border-accent aria-pressed:bg-fill-selected">
                    {t(`connections.actions.show.${one}`)}
                  </Button>
                ))}
              </div>
            )}
          </div>
        )}
        {app.leaves_record && (
          <p className="max-w-prose text-label break-words">
            {app.leaves_record.about[language]}{' '}
            <a href={app.leaves_record.docs} target="_blank" rel="noreferrer" className="underline underline-offset-2">
              {t('connections.actions.leaves.terms', { system: app.name })}
            </a>
          </p>
        )}
        <LetIn app={app} />
        {isNothing && <p>{t('connections.actions.find.none')}</p>}
        {shown.length > 0 && (
          <Table
            title={t('connections.actions.title')}
            columns={[...(connection ? [t('connections.actions.allowed')] : []), t('connections.actions.name'), t('connections.actions.does'), ...(connection ? [t('connections.actions.before')] : []), t('connections.actions.system')]}
            groups={partsOf(app, shown, language)}
            row={([id, one]) => {
              const isHere = !connection || isAllowed(allows!.actions, id)
              const asks = uses === null ? undefined : askedBefore(uses, id)
              return {
                id,
                head: (
                  <>
                    <Link {...linkTo('action', id)}>{one.title[language]}</Link>
                    {isNew(one, now) && <span className="ms-2 text-secondary">{t('connections.actions.new')}</span>}
                    {one.about && <span className="block text-secondary">{one.about[language]}</span>}
                  </>
                ),
                isAt: connection ? 1 : 0,
                cells: [
                  ...(connection ? [<Allowed key="allowed" isYes={isHere} />] : []),
                  <Does key="does" one={one} />,
                  ...(connection ? [asks === undefined ? '…' : <Before key="before" asks={asks} isPlain={!isHere || !one.changes} />] : []),
                  <Rights key="rights" app={app} one={one} missing={missing} />,
                ],
              }
            }}
          />
        )}
        {starts.length === 0 && found === null && <p className="text-label text-secondary">{t('connections.starts.none', { system: app.name })}</p>}
        {begins.length > 0 && (
          <Table
            title={t('connections.starts')}
            columns={[...(connection ? [t('connections.actions.allowed')] : []), t('connections.starts.name'), t('connections.starts.how'), t('connections.actions.system')]}
            groups={[{ id: '', title: null, entries: begins }]}
            row={([id, one]) => ({
              id,
              head: (
                <>
                  <Link {...linkTo('start', id)}>{one.title[language]}</Link>
                  {one.about && <span className="block text-secondary">{one.about[language]}</span>}
                </>
              ),
              isAt: connection ? 1 : 0,
              cells: [...(connection ? [<Allowed key="allowed" isYes={isAllowed(allows!.starts, id)} />] : []), t(one.event ? 'connections.starts.tells' : 'connections.starts.asks', { system: app.name }), <Rights key="rights" app={app} one={one} missing={missing} />],
            })}
          />
        )}
      </div>
      <div className={`w-full min-w-0 space-y-4 xl:shrink-0 ${isTried ? 'xl:w-96 2xl:w-112' : 'xl:w-80 2xl:w-96'}`}>
        {connection?.ready.lacks && <Lacks app={app} connection={connection.name} lacks={connection.ready.lacks} />}
        {isTried && <TryHere area={area} app={app} connection={connection} action={open?.kind === 'action' ? open : null} heading={heading} refresh={known.refresh} timeZone={timeZone} />}
        {open && <Details missing={missing} key={`${open.kind}/${open.id}`} heading={isTried && open.kind === 'action' ? undefined : heading} app={app} open={open} only={allows?.only[open.id]} isAllowed={connection === null || isAllowed(open.kind === 'action' ? allows!.actions : allows!.starts, open.id)} />}
        {mayTry && !isTried && open?.kind === 'action' && <NotTried area={area.id} app={app.id} action={open.id} connection={connection.name} other={isForTests ? connections.find(({ test }) => test) : undefined} isForTests={isForTests} />}
      </div>
    </div>
  )
}

/** Who may try an action, as `connections.tries.start` says it. */
const TRYING: readonly string[] = ['builder', 'operator', 'administrator']

/** The form and what came back: a large part of the code, for the few people who try something. */
function TryHere(props: Omit<TryItProps, 'examples'>) {
  const { id } = props.app
  const page = useMemo(() => ({ path: `connections/try/${id}`, load: async (): Promise<ComponentType<Omit<TryItProps, 'examples'>>> => {
    const form = withLateTexts(import('../tries/TryIt.tsx'), 'connect', 'connections', 'connections.account', 'connections.actions', 'connections.setUp', 'connections.try', 'content.kind', 'inbox.comes', 'inbox.problem', 'sending', 'starts.form')
    const [{ TryIt }, examples] = await Promise.all([form, loadExamples(id)])
    return (given) => <TryIt {...given} examples={examples} />
  } }), [id])
  return <OpenPage page={page} {...props} />
}

/** Why nothing can be tried here, and with which connection it can. */
function NotTried({ area, app, action, connection, other, isForTests }: { area: string; app: string; action: string; connection: string; other: { name: string } | undefined; isForTests: boolean }) {
  const { t } = useTexts()
  return (
    <section aria-labelledby="not-tried" className="space-y-1 rounded-lg border bg-paper px-4 py-3 text-label">
      <h2 id="not-tried" className="font-semibold">
        {t('connections.actions.notTried.title')}
      </h2>
      <p className="break-words text-secondary">{isForTests ? t('connections.actions.notTried.connection', { connection }) : t('connections.actions.notTried.area')}</p>
      {other && (
        <Link to={systemPath(area, app, { connection: other.name, action })} className="underline underline-offset-2">
          {t('connections.actions.notTried.other', { connection: other.name })}
        </Link>
      )}
    </section>
  )
}

/** What the address names, or else the first one. */
function openIn({ actions, starts = {} }: AppDescription, query: URLSearchParams): Chosen | null {
  const [action, start] = [query.get('action'), query.get('start')]
  if (action !== null && Object.hasOwn(actions, action)) return { kind: 'action', id: action, one: actions[action]! }
  if (start !== null && Object.hasOwn(starts, start)) return { kind: 'start', id: start, one: starts[start]! }
  const first = Object.entries(actions)[0]
  return first ? { kind: 'action', id: first[0], one: first[1] } : null
}

const KINDS = ['all', 'reads', 'changes', 'new'] as const
type Kind = (typeof KINDS)[number]
const NEW_FOR = 90 * 86_400_000
const isNew = ({ added }: Pick<ActionDescription, 'added'>, now: number): boolean => added !== undefined && now - Date.parse(added) < NEW_FOR
const IS_OF: Record<Kind, (one: ActionDescription, now: number) => boolean> = { all: () => true, reads: ({ changes }) => !changes, changes: ({ changes }) => changes, new: isNew }

interface Group<Entry> {
  id: string
  /** Null: there are no headings. */
  title: string | null
  entries: readonly Entry[]
}
/** The actions under the headings of the system, without those that have nothing to show. */
function partsOf({ parts }: AppDescription, all: ReadonlyArray<[string, ActionDescription]>, language: 'en' | 'de'): Group<[string, ActionDescription]>[] {
  if (!parts) return [{ id: '', title: null, entries: all }]
  return Object.entries(parts).flatMap(([id, title]) => {
    const entries = all.filter(([, one]) => one.part === id)
    return entries.length === 0 ? [] : [{ id, title: title[language], entries }]
  })
}

/** Whether it only reads, changes something, or asks a person each time, and whether something takes it back. */
function Does({ one: { changes, undo, asks_first: asks = [] } }: { one: ActionDescription }) {
  const { t } = useTexts()
  if (!changes) return <Pill tone="good">{t('connections.actions.reads')}</Pill>
  const isAlways = asks.some(({ when }) => when === undefined)
  return (
    <>
      <Pill tone={isAlways ? 'bad' : 'info'}>{t(isAlways ? 'connections.actions.first' : 'connections.actions.changes')}</Pill>
      {!isAlways && asks.length > 0 && <span className="mt-0.5 block">{t('connections.actions.first.sometimes')}</span>}
      <span className="mt-0.5 block text-secondary">{t(undo ? 'connections.actions.changes.undo' : 'connections.actions.changes.forGood')}</span>
    </>
  )
}

/** Why a person says yes first, also when a package asks nobody. */
function WhyFirst({ one: { asks_first: asks = [], input } }: { one: ActionDescription }) {
  const { t } = useTexts()
  return asks.map(({ because, when }, index) => (
    <p key={index} className="mt-1 break-words">
      {t(`connections.actions.first.${because}`)}
      {when && ` ${t('connections.actions.first.when', { field: input.properties[when.field]?.title ?? when.field })}`}
    </p>
  ))
}

interface TableRow {
  id: string
  head: ReactNode
  /** Which column the name of the row is. */
  isAt: number
  cells: ReactNode[]
}
/** Where its place is too narrow for the columns, as on a phone, each row is a block, and the roles say that it is a table all the same. */
function Table<Entry>({ title, columns, groups, row }: { title: string; columns: readonly string[]; groups: ReadonlyArray<Group<Entry>>; row(entry: Entry): TableRow }) {
  return (
    <section aria-label={title}>
      <h2 className="mb-2 text-title">{title}</h2>
      <div className="@container rounded-lg border bg-paper">
        <table role="table" aria-label={title} className="w-full border-collapse text-start text-label @max-xl:block">
          <thead role="rowgroup" className="@max-xl:sr-only">
            <tr role="row" className="text-secondary">
              {columns.map((column) => (
                <th key={column} role="columnheader" scope="col" className="border-0 px-3 py-2 text-start font-normal">
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          {groups.map((group) => (
            <tbody key={group.id} role="rowgroup" className="@max-xl:block">
              {group.title !== null && (
                <tr role="row" className="border-t @max-xl:block @max-xl:px-3">
                  <th role="rowheader" scope="rowgroup" colSpan={columns.length} className="border-0 px-3 pt-4 pb-1 text-start font-semibold text-secondary @max-xl:block @max-xl:px-0">
                    {group.title}
                  </th>
                </tr>
              )}
              {group.entries.map(row).map(({ id, head, isAt, cells }) => (
                <tr key={id} role="row" className="border-t border-subtle @max-xl:block @max-xl:px-3 @max-xl:py-2 @xl:has-[a[aria-current]]:bg-fill-selected">
                  {[...cells.slice(0, isAt), null, ...cells.slice(isAt)].map((cell, index) =>
                    index === isAt ? (
                      <th key="head" role="rowheader" scope="row" className="min-w-0 border-0 px-3 py-2 text-start align-top font-normal break-words @max-xl:block @max-xl:p-0">
                        {head}
                      </th>
                    ) : (
                      <td key={columns[index]} role="cell" className="border-0 px-3 py-2 align-top @max-xl:flex @max-xl:flex-wrap @max-xl:gap-x-2 @max-xl:p-0">
                        <span aria-hidden className="text-secondary @xl:hidden">
                          {columns[index]}:
                        </span>
                        <span className="min-w-0 break-words">{cell}</span>
                      </td>
                    ),
                  )}
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </div>
    </section>
  )
}

function Allowed({ isYes }: { isYes: boolean }) {
  const { t } = useTexts()
  return <Pill tone={isYes ? 'good' : 'none'}>{t(isYes ? 'connections.actions.yes' : 'connections.actions.no')}</Pill>
}

/** `isPlain`: nobody expects that a person is asked, because it only reads, or because it is not allowed at all. */
function Before({ asks, isPlain }: { asks: ReturnType<typeof askedBefore>; isPlain: boolean }) {
  const { t } = useTexts()
  if (asks === 'always' || asks === 'sometimes') return <Pill tone="info">{t(`connections.actions.asks.${asks}`)}</Pill>
  return <>{isPlain ? '–' : t(asks === null ? 'connections.actions.before.none' : 'connections.actions.asks.never')}</>
}

const worksAsProgram = ({ sign_in: { program, certificate } }: AppDescription): boolean => (program ?? certificate) !== undefined

/** With whose account it works, and who over there has to agree before anybody can. */
function WhoseAccount({ app, one }: { app: AppDescription; one: Needing }) {
  const { t } = useTexts()
  if (app.sign_in.consent === undefined) return null
  const whose = !worksAsProgram(app) ? 'accounts' : isForPeopleOnly(app, one) ? 'people' : 'program'
  const needed = [...new Set([one.right, ...Object.values(one.right_with ?? {})].flatMap((right) => rightsOf({ right })))]
  const first = needed.filter((right) => app.rights[right]?.by_administrator)
  // a system that names no such right says nothing about who agrees
  const isKnown = Object.values(app.rights).some((right) => right.by_administrator)
  return (
    <div className="mt-2 space-y-1">
      <p>{t(`connections.actions.account.${whose}`)}</p>
      {isKnown && needed.length > 0 && <p>{first.length > 0 ? t('connections.actions.account.administrator', { system: app.name, rights: first.join(', ') }) : t('connections.actions.account.themselves')}</p>}
    </div>
  )
}

type Needing = Pick<ActionDescription, 'right' | 'right_with' | 'input'> & Partial<Pick<ActionDescription, 'person_only'>>
/** Rights that the system gives an app only after it has looked at it, and where somebody asks for that. */
function LetIn({ app }: { app: AppDescription }) {
  const { t, language } = useTexts()
  const pages = [...new Set(Object.values(app.rights).flatMap(({ by_vendor: page }) => page ?? []))]
  if (pages.length === 0) return null
  const all = Object.values(app.actions)
  const needing = all.filter((one) => [one.right, ...Object.values(one.right_with ?? {})].flatMap((right) => rightsOf({ right })).some((name) => app.rights[name]?.by_vendor))
  const titles = new Intl.ListFormat(language).format(needing.map(({ title }) => t('connections.actions.letIn.name', { action: title[language] })))
  return (
    <p className="max-w-prose text-label break-words">
      {needing.length === all.length ? t('connections.actions.letIn.all', { system: app.name }) : t('connections.actions.letIn.some', { system: app.name, actions: titles })}{' '}
      {pages.map((page) => (
        <a key={page} href={page} target="_blank" rel="noreferrer" className="underline underline-offset-2">
          {t('connections.actions.letIn.where', { system: app.name })}
        </a>
      ))}
    </p>
  )
}

/**
 * What it needs. `inFull` also says what it needs in place of it when a field says something, such as the address of a shared mailbox. The list
 * says of those only what is missing, so that a line of it stays short.
 */
function Rights({ app, one, missing, inFull = false }: { app: AppDescription; one: Needing; missing: ReadonlySet<string>; inFull?: boolean }) {
  const { t, language } = useTexts()
  const rights = rightsOf(one)
  const others = Object.entries(one.right_with ?? {}).filter(([, right]) => inFull || rightsOf({ right }).some((name) => missing.has(name)))
  // where people agree with their own accounts, a sentence of its own says it
  const isForPeople = inFull && app.sign_in.consent === undefined && worksAsProgram(app) && isForPeopleOnly(app, one)
  const list = (all: readonly string[]) =>
    all.map((right) => (
      <span key={right} title={app.rights[right]?.title[language]} className="block">
        <Right name={right} />
        {app.rights[right]?.by_administrator && <span className="text-muted-foreground"> {t('connections.actions.right.administrator')}</span>}
        {app.rights[right]?.by_vendor && <span className="text-muted-foreground"> {t('connections.actions.right.vendor', { system: app.name })}</span>}
        {missing.has(right) && <span className="font-medium text-destructive"> {t('connections.actions.missing')}</span>}
      </span>
    ))
  return (
    <>
      {rights.length === 0 ? t('connections.actions.right.none') : list(rights)}
      {others.map(([field, right]) => (
        <span key={field} className="mt-1 block">
          <span className="block text-secondary">{t('connections.actions.right.with', { field: one.input.properties[field]?.title ?? field })}</span>
          {list(rightsOf({ right }))}
        </span>
      ))}
      {isForPeople && <span className="mt-1 block text-muted-foreground">{t('connections.actions.right.person')}</span>}
    </>
  )
}

interface DetailsProps {
  missing: ReadonlySet<string>
  /** Where the keyboard goes when somebody chooses it. Not there: to the form above it. */
  heading: React.RefObject<HTMLHeadingElement> | undefined
  app: AppDescription
  open: Chosen
  /** The values to which the settings of the area hold a field. */
  only: Record<string, readonly string[]> | undefined
  isAllowed: boolean
}
function Details({ heading, app, open, only = {}, isAllowed: isHere, missing }: DetailsProps) {
  const { t, language } = useTexts()
  const { kind, id, one } = open
  const bounds = kind === 'action' ? Object.entries(one.bounds ?? {}).filter(([field]) => !Object.hasOwn(only, field)) : []
  const [first, others] = [bounds.filter(([, { needed }]) => needed), bounds.filter(([, { needed }]) => !needed)].map((some) => some.map(([field]) => field).join(', '))
  const leaves = kind === 'action' ? leavesRecord(app, one) : null
  const limits = [
    ...(leaves ? [leaves.hours === 0 ? t('connections.actions.leaves.run') : leaves.hours > 48 ? t('connections.actions.leaves.days', { count: Math.floor(leaves.hours / 24) }) : t('connections.actions.leaves.hours', { count: leaves.hours })] : []),
    ...Object.entries(only).map(([field, values]) => t('connections.actions.limits.only', { field, values: values.map(visible).join(', ') })),
    ...(first ? [t('connections.actions.limits.only.needed', { fields: first })] : []),
    ...(others ? [t('connections.actions.limits.only.possible', { fields: others })] : []),
    ...(app.pace?.at_once === undefined ? [] : [t('connections.actions.limits.pace', { count: app.pace.at_once })]),
    ...(kind === 'action' && one.changes ? [t('connections.actions.limits.package')] : []),
  ]
  const many = kind === 'action' && isList(one)
  const output = many && one.output.type === 'array' ? one.output.items : one.output
  return (
    <section aria-labelledby="chosen" className="space-y-4 rounded-lg border bg-paper px-4 py-4 text-label">
      <div>
        <h2 ref={heading} id="chosen" tabIndex={-1} className="text-title break-words">
          {one.title[language]}
        </h2>
        {one.about && <p className="break-words text-secondary">{one.about[language]}</p>}
        {!isHere && <p className="mt-1 font-medium">{t('connections.actions.notAllowed')}</p>}
        {kind === 'action' && <WhyFirst one={one} />}
      </div>
      <Fields title={t('connections.actions.needs')} of={one.input} none={t('connections.actions.needs.nothing')} />
      {kind === 'action' && one.changes && <p>{t(`connections.actions.repeat.${one.repeat!}`)}</p>}
      {limits.length > 0 && (
        <div>
          <h3 className="mb-1 font-semibold">{t('connections.actions.limits')}</h3>
          <ul className="list-disc space-y-1 ps-5">
            {limits.map((line) => (
              <li key={line} className="break-words">
                {line}
              </li>
            ))}
          </ul>
        </div>
      )}
      <Fields title={t('connections.actions.gets')} about={many ? t('connections.actions.gets.list') : undefined} of={output} none={t('connections.actions.gets.nothing')} />
      <div>
        <h3 className="mb-1 font-semibold">{t('connections.actions.system')}</h3>
        <Rights app={app} one={one} missing={missing} inFull />
        <WhoseAccount app={app} one={one} />
      </div>
      <Example app={app} kind={kind} id={id} />
      <p>
        <a href={one.docs} target="_blank" rel="noreferrer" className="underline underline-offset-2">
          {t('connections.actions.docs', { system: app.name })}
        </a>
      </p>
    </section>
  )
}

function Fields({ title, about, of, none }: { title: string; about?: string | undefined; of: DataSchema; none: string }) {
  const texts = useTexts()
  const lines = of.type === 'object' ? linesOf(texts, of) : []
  return (
    <div>
      <h3 className="mb-1 font-semibold">{title}</h3>
      {lines.length === 0 ? (
        <p>{none}</p>
      ) : (
        <>
          {about !== undefined && <p>{about}</p>}
          <dl className="divide-y divide-subtle">
            {lines.map(({ name, title: called, kind, isNeeded }) => (
              <div key={name} className="flex flex-wrap gap-x-3 py-1">
                <dt className="w-24 shrink-0 font-mono text-mono-ui break-all">{name}</dt>
                <dd className="min-w-0 flex-1 basis-40 break-words">
                  {kind}
                  {isNeeded && <span className="text-secondary"> · {texts.t('connections.actions.needed')}</span>}
                  {called !== null && (
                    <span lang="en" className="block text-secondary">
                      {called}
                    </span>
                  )}
                </dd>
              </div>
            ))}
          </dl>
        </>
      )}
    </div>
  )
}

/** The same example that the tests of the system play. */
function Example({ app, kind, id }: { app: AppDescription; kind: Chosen['kind']; id: string }) {
  const { t } = useTexts()
  const [isOpen, setOpen] = useState(false)
  const page = useMemo(() => ({ path: `connections/examples/${app.id}`, load: async (): Promise<ComponentType<{ kind: Chosen['kind']; id: string }>> => {
    const examples: ShownExamples | null = await loadExamples(app.id)
    return (one) => <Shown example={examples?.[one.kind === 'action' ? 'actions' : 'starts'][one.id]} />
  } }), [app.id])
  return (
    <div className="space-y-2">
      <Button aria-expanded={isOpen} onClick={() => setOpen(!isOpen)}>
        {t('connections.example.show')}
      </Button>
      {isOpen && (
        <>
          <p className="text-secondary">{t('connections.example.what', { system: app.name })}</p>
          <OpenPage page={page} kind={kind} id={id} />
        </>
      )}
    </div>
  )
}

function Shown({ example }: { example: ShownExample | undefined }) {
  const { t } = useTexts()
  if (!example) return null
  const { input, sent, output } = example
  const parts: Array<[title: string, text: string]> = [
    [t('connections.example.goes'), JSON.stringify(input, null, 2)],
    ...(sent ? [[t('connections.example.sent'), `${sent.method} ${sent.path}${sent.body === undefined ? '' : `\n\n${typeof sent.body === 'string' ? sent.body : JSON.stringify(sent.body, null, 2)}`}`] as [string, string]] : []),
    [t('connections.example.back'), JSON.stringify(output, null, 2)],
  ]
  return (
    <dl className="space-y-2">
      {parts.map(([title, text]) => (
        <div key={title}>
          <dt className="font-semibold">{title}</dt>
          <dd>
            <pre className="rounded-md border bg-paper px-3 py-2 font-mono text-mono-ui whitespace-pre-wrap wrap-anywhere">{visible(text)}</pre>
          </dd>
        </div>
      ))}
    </dl>
  )
}
