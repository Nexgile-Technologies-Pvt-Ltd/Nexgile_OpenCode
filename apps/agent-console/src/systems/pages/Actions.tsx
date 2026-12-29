/** The actions and starts of a system as a list, and the chosen one in full: its fields, its limits, what a second request does, and an example. */
import { CatalogueSearch } from '@nexgile/agent-connectors/search'
import { type ShownExample, type ShownExamples, loadExamples, summaryOf } from '@nexgile/agent-connectors/late'
import { type ActionDescription, type AppDescription, isList, rightsOf, type StartDescription } from '@nexgile/agent-connectors/schema'
import { isForPeopleOnly } from '@nexgile/agent-connectors/rights'
import type { DataSchema } from '@nexgile/agent-spec/schema'
import { type ComponentType, type ReactNode, useMemo, useRef, useState } from 'react'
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
function Listed({ area, app, chosen: connection, uses }: OfSystemProps & { uses: readonly PackageUse[] | null }) {
  const { t, language } = useTexts()
  const { address } = useConsole()
  const [text, setText] = useState('')
  const search = useMemo(() => new CatalogueSearch([summaryOf(app)]), [app])
  const found = text.trim() === '' ? null : new Set(search.find(text, { most: Infinity }).map(({ kind, id }) => `${kind}/${id}`))
  const [actions, starts] = [Object.entries(app.actions), Object.entries(app.starts ?? {})]
  const isShown = (kind: string, id: string): boolean => found === null || found.has(`${kind}/${id}`)
  const [shown, begins] = [actions.filter(([id]) => isShown('action', id)), starts.filter(([id]) => isShown('start', id))]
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
  return (
    <div className="flex flex-col items-start gap-6 xl:flex-row">
      <div className="w-full min-w-0 grow space-y-6">
        {actions.length + starts.length > MANY && (
          <label className="block w-full text-label sm:w-72">
            <span className="mb-1 block text-secondary">{t('connections.actions.find')}</span>
            <input type="search" value={text} maxLength={200} onChange={(event) => setText(event.target.value)} className={FIELD} />
          </label>
        )}
        {isNothing && <p>{t('connections.actions.find.none')}</p>}
        {shown.length > 0 && (
          <Table
            title={t('connections.actions.title')}
            columns={[...(connection ? [t('connections.actions.allowed')] : []), t('connections.actions.name'), t('connections.actions.changes'), ...(connection ? [t('connections.actions.before')] : []), t('connections.actions.system')]}
            rows={shown.map(([id, one]) => {
              const isHere = !connection || isAllowed(allows!.actions, id)
              const asks = uses === null ? undefined : askedBefore(uses, id)
              return {
                id,
                head: (
                  <>
                    <Link {...linkTo('action', id)}>{one.title[language]}</Link>
                    {one.about && <span className="block text-secondary">{one.about[language]}</span>}
                  </>
                ),
                isAt: connection ? 1 : 0,
                cells: [
                  ...(connection ? [<Allowed key="allowed" isYes={isHere} />] : []),
                  t(changesOf(one)),
                  ...(connection ? [asks === undefined ? '…' : <Before key="before" asks={asks} isPlain={!isHere || !one.changes} />] : []),
                  <Rights key="rights" app={app} one={one} missing={missing} />,
                ],
              }
            })}
          />
        )}
        {starts.length === 0 && found === null && <p className="text-label text-secondary">{t('connections.starts.none', { system: app.name })}</p>}
        {begins.length > 0 && (
          <Table
            title={t('connections.starts')}
            columns={[...(connection ? [t('connections.actions.allowed')] : []), t('connections.starts.name'), t('connections.starts.how'), t('connections.actions.system')]}
            rows={begins.map(([id, one]) => ({
              id,
              head: (
                <>
                  <Link {...linkTo('start', id)}>{one.title[language]}</Link>
                  {one.about && <span className="block text-secondary">{one.about[language]}</span>}
                </>
              ),
              isAt: connection ? 1 : 0,
              cells: [...(connection ? [<Allowed key="allowed" isYes={isAllowed(allows!.starts, id)} />] : []), t(one.event ? 'connections.starts.tells' : 'connections.starts.asks', { system: app.name }), <Rights key="rights" app={app} one={one} missing={missing} />],
            }))}
          />
        )}
      </div>
      <div className="w-full min-w-0 space-y-4 xl:w-80 xl:shrink-0 2xl:w-96">
        {connection?.ready.lacks && <Lacks app={app} connection={connection.name} lacks={connection.ready.lacks} />}
        {open && <Details key={`${open.kind}/${open.id}`} heading={heading} app={app} open={open} only={allows?.only[open.id]} isAllowed={connection === null || isAllowed(open.kind === 'action' ? allows!.actions : allows!.starts, open.id)} />}
      </div>
    </div>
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

const changesOf = ({ changes, undo }: ActionDescription) => (changes ? (undo ? 'connections.actions.changes.undo' : 'connections.actions.changes.forGood') : 'connections.actions.changes.no')

interface TableRow {
  id: string
  head: ReactNode
  /** Which column the name of the row is. */
  isAt: number
  cells: ReactNode[]
}
/** Where its place is too narrow for the columns, as on a phone, each row is a block, and the roles say that it is a table all the same. */
function Table({ title, columns, rows }: { title: string; columns: readonly string[]; rows: readonly TableRow[] }) {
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
          <tbody role="rowgroup" className="@max-xl:block">
            {rows.map(({ id, head, isAt, cells }) => (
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

type Needing = Pick<ActionDescription, 'right' | 'right_with' | 'input'> & Partial<Pick<ActionDescription, 'person_only'>>
/** What it needs, and below that what it needs in place of it when a field says something, such as the address of a shared mailbox. */
function Rights({ app, one, missing }: { app: AppDescription; one: Needing; missing: ReadonlySet<string> }) {
  const { t, language } = useTexts()
  const rights = rightsOf(one)
  const isForPeople = (app.sign_in.program ?? app.sign_in.certificate) !== undefined && isForPeopleOnly(app, one)
  const list = (all: readonly string[]) =>
    all.map((right) => (
      <span key={right} title={app.rights[right]?.title[language]} className="block">
        <Right name={right} />
        {app.rights[right]?.by_administrator && <span className="text-muted-foreground"> {t('connections.actions.right.administrator')}</span>}
        {missing.has(right) && <span className="font-medium text-destructive"> {t('connections.actions.missing')}</span>}
      </span>
    ))
  return (
    <>
      {rights.length === 0 ? t('connections.actions.right.none') : list(rights)}
      {Object.entries(one.right_with ?? {}).map(([field, right]) => (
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
  heading: React.RefObject<HTMLHeadingElement>
  app: AppDescription
  open: Chosen
  /** The values to which the settings of the area hold a field. */
  only: Record<string, readonly string[]> | undefined
  isAllowed: boolean
}
function Details({ heading, app, open, only = {}, isAllowed: isHere }: DetailsProps) {
  const { t, language } = useTexts()
  const { kind, id, one } = open
  const bounds = kind === 'action' ? Object.entries(one.bounds ?? {}).filter(([field]) => !Object.hasOwn(only, field)) : []
  const [first, others] = [bounds.filter(([, { needed }]) => needed), bounds.filter(([, { needed }]) => !needed)].map((some) => some.map(([field]) => field).join(', '))
  const limits = [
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
