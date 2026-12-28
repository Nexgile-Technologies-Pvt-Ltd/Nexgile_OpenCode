/** One role of an area: its models in their order, the values with which they work, and what a person has changed and not saved yet. */
import { useEffect, useId, useRef, useState } from 'react'
import type { Answer, ApiError } from '../../api/client.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { maySee } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { type Shown, useConsole, useTexts } from '../../state/console.tsx'
import { failureOf, Lost } from '../../state/lost.ts'
import { Button } from '../../ui/Button.tsx'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { useHeard } from '../../ui/Voice.tsx'
import { type Connection, type Draft, draftOf, isChanged, type ModelsOfArea, type Role, type Test, testKey, testOf } from '../draft.ts'
import { linesOf } from '../standing.ts'
import { namesIn, roleUse, valueNames } from '../words.ts'
import { AddModel } from './ModelDialog.tsx'
import { ModelRows } from './ModelRows.tsx'
import { SaveRole } from './SaveRole.tsx'
import { Values } from './Values.tsx'

export interface RoleCardProps {
  area: AreaOfMe
  me: { id: string }
  role: Role
  connections: readonly Connection[]
  timeZone: string
  hasMainList: boolean
  known: Shown<ModelsOfArea>
  /** The names of the models that the area uses already, by their connection. */
  models: ReadonlyMap<string, readonly string[]>
}

/** `base`: the number of the change on which it was made. Null: there was none. */
export interface Edit {
  draft: Draft
  base: number | null
}
/** What nobody has saved yet stays while the person looks at another page. */
const kept = new Map<string, Edit>()

export function RoleCard({ area, me, role, connections, timeZone, hasMainList, known, models }: RoleCardProps) {
  const texts = useTexts()
  const { t } = texts
  const { client, voice } = useConsole()
  const id = useId()
  const place = `${area.id}/${role.role}`
  const [edit, setKept] = useState<Edit | null>(() => kept.get(place) ?? null)
  const [tests, setTests] = useState<ReadonlyMap<string, Test>>(new Map())
  const [running, setRunning] = useState<ReadonlySet<string>>(new Set())
  const [problem, setProblem] = useState<ApiError | Lost | 'long' | null>(null)
  const isThere = useRef(true)
  useEffect(() => {
    isThere.current = true
    return () => void (isThere.current = false)
  }, [])

  const { setting } = role
  const number = setting?.change?.number ?? null
  const mayChange = maySee({ needs: 'settings.set' }, area.roles)
  const isOpen = mayChange && setting !== null && setting.may === 'free' && setting.waits === null && role.writes
  const saved = draftOf(setting?.value ?? asValue(role))
  const draft = edit?.draft ?? saved
  const setEdit = (next: Edit | null): void => {
    if (next) kept.set(place, next)
    else kept.delete(place)
    setKept(next)
  }
  const change = (next: Draft): void => setEdit(isChanged(next, setting!.value) ? { draft: next, base: edit?.base ?? number } : null)
  useEffect(() => {
    if (!edit) return
    // the browser asks before it throws away what nobody has saved
    const stay = (event: BeforeUnloadEvent): void => event.preventDefault()
    window.addEventListener('beforeunload', stay)
    return () => window.removeEventListener('beforeunload', stay)
  }, [edit === null])

  useHeard(() => (edit ? t('models.unsaved') : ''))

  const lines = linesOf(draft, role, tests, running)
  const mayTest = maySee({ needs: 'models.test' }, area.roles) && role.writes && lines.length > 0
  const keys = draft.models.map((one) => testKey({ ...one, ...draft.values }))
  const test = async (): Promise<void> => {
    setProblem(null)
    setRunning(new Set(keys))
    voice.say(t('models.test.runs', { count: keys.length }))
    let trouble: typeof problem = null
    const answers = await Promise.all(
      keys.map(async (key, index): Promise<Test | null> => {
        try {
          const { state, test } = await client('models.test', { params: { area: area.id }, body: testOf(draft, index) }, { timeoutMs: 30_000 })
          if (state === 'running') trouble ??= 'long'
          if (test && isThere.current) setTests((before) => new Map(before).set(key, test))
          return test
        } catch (error) {
          trouble = failureOf(error)
          return null
        } finally {
          if (isThere.current) setRunning((before) => new Set([...before].filter((one) => one !== key)))
        }
      }),
    )
    if (!isThere.current) return
    setProblem(trouble)
    const good = answers.filter((one) => one?.problem === null).length
    if (trouble === null) voice.say(t('models.test.over', { good, count: answers.length }))
    void known.refresh()
  }

  const notTaken = lines.flatMap(({ one, known: found }) => {
    const { temperature, topP, agentsMaySet } = draft.values
    const asked = (found?.doesNotTake ?? []).filter((name) => (name === 'temperature' ? (temperature ?? agentsMaySet?.temperature) : (topP ?? agentsMaySet?.topP)) !== undefined)
    return asked.length === 0 ? [] : [t('models.leavesOut', { model: visible(one.model), values: valueNames(texts, asked) })]
  })
  return (
    <section aria-labelledby={id} className="min-w-0 rounded-lg border bg-paper">
      <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 px-4 pt-4 pb-2">
        <h2 id={id} tabIndex={-1} className="min-w-0 flex-1 basis-40 text-label-lg font-semibold wrap-anywhere">
          {t('models.role', { role: visible(role.role) })}
        </h2>
        <p className="text-label text-secondary" title={role.packages.length > 0 ? namesIn(texts, role.packages) : undefined}>
          {roleUse(texts, role, hasMainList)}
        </p>
        {mayTest && (
          <Button disabled={running.size > 0} onClick={() => void test()}>
            {t(lines.length === 1 ? 'models.test' : 'models.test.all')}
          </Button>
        )}
      </div>
      {lines.length === 0 ? (
        <p className="px-4 pb-4 text-label">{t(role.agents > 0 ? 'models.none.asked' : 'models.none')}</p>
      ) : (
        <ModelRows area={area.id} lines={lines} draft={draft} connections={connections} timeZone={timeZone} isOpen={isOpen} hasList={role.role !== 'reserve'} change={change} of={role.role} />
      )}
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 px-4 pb-4 [&>button]:justify-self-start">
        <div role="alert" className="empty:hidden">
          {problem === 'long' ? <Notice>{t('models.test.long')}</Notice> : problem instanceof Lost ? <Notice kind="bad">{t('models.test.unsure')}</Notice> : problem && <ErrorWords error={problem} />}
        </div>
        {isOpen && role.role !== 'reserve' && <AddModel draft={draft} connections={connections} models={models} change={change} />}
        {role.writes && lines.length > 0 && <Values draft={draft} role={role} connections={connections} isOpen={isOpen} change={change} />}
        {notTaken.map((sentence) => (
          <p key={sentence} className="text-label">
            {sentence}
          </p>
        ))}
        {role.writes && lines.length > 0 && <p className="text-label text-secondary">{role.agents > 0 ? t('models.values.tests', { count: role.agents }) : t('models.values.report')}</p>}
        {mayChange && !isOpen && <WhyClosed area={area.id} role={role} />}
        {edit && setting && (
          <SaveRole
            area={area.id}
            me={me.id}
            role={role}
            setting={setting}
            edit={edit}
            lines={lines}
            known={known}
            takeNew={() => {
              setEdit(null)
              document.getElementById(id)?.focus()
              voice.say(t('models.undone'))
            }}
            onSaved={() => setEdit(null)}
          />
        )}
      </div>
    </section>
  )
}

/** What the page shows of a role that nobody can change here, in the form of a change. */
const asValue = ({ models, thinking, temperature, topP, agentsMaySet, slowAfter }: Role): unknown => {
  if (models.length === 0) return null
  const [first, ...next] = models.map(({ connection, model, when, price }) => ({ connection, model, ...(when && { when }), ...(price?.from === 'settings' && { prices: { input: price.input, output: price.output } }) }))
  const range = { ...(agentsMaySet.temperature && { temperature: agentsMaySet.temperature }), ...(agentsMaySet.topP && { topP: agentsMaySet.topP }) }
  return { ...first, thinking, slowAfter, ...(temperature !== null && { temperature }), ...(topP !== null && { topP }), ...(Object.keys(range).length > 0 && { agentsMaySet: range }), ...(next.length > 0 && { next }) }
}

/** An administrator reads why there is nothing to change. */
function WhyClosed({ area, role: { setting, writes } }: { area: string; role: Role }) {
  const texts = useTexts()
  const { t } = texts
  // the page says it once for all roles
  if (setting === null) return null
  const toChanges = (
    <Link to={areaPath(area, 'changes')} className="font-medium underline underline-offset-2">
      {t('models.closed.changes')}
    </Link>
  )
  if (setting.waits) {
    const { by, reason } = setting.waits
    return (
      <Notice title={t('models.closed.waits', { who: visible(by.name ?? by.id) })}>
        <p className="wrap-anywhere">{t('changes.reason.is', { reason: visible(reason) })}</p>
        {toChanges}
      </Notice>
    )
  }
  if (setting.may === 'locked') return <Notice>{t('changes.may.locked')}</Notice>
  return writes ? null : <p className="text-label">{toChanges}</p>
}

export type Saved = Answer<'settings.set'>
