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
import { ProofLine } from '../../proofs/ProofLine.tsx'
import { asValue, type Connection, type Draft, isChanged, type ModelsOfArea, type OneLevel, type Role, savedDraft, type Test, testKey, testOf } from '../draft.ts'
import { areOnlyLevelsChanged, mayHaveLevels } from '../levels.ts'
import { type Edit, hasCome, keep, keptOf } from '../kept.ts'
import { type Elsewhere, linesOf } from '../standing.ts'
import { dollarsIn, isForPictures, namesIn, roleUse, valueNames } from '../words.ts'
import { LevelsCard } from './LevelsCard.tsx'
import { AddModel } from './ModelDialog.tsx'
import { ModelRows } from './ModelRows.tsx'
import { SaveRole } from './SaveRole.tsx'
import { UsedBy } from './UsedBy.tsx'
import { Values } from './Values.tsx'

export interface RoleCardProps {
  area: AreaOfMe
  me: { id: string }
  role: Role
  connections: readonly Connection[]
  timeZone: string
  /** The day of the list of prices that comes with the Runtime. */
  listDay: string
  hasMainList: boolean
  known: Shown<ModelsOfArea>
  /** Whether tests can be started from here, and where. */
  packageTests: ModelsOfArea['tests']
  /** The names of the models that the area uses already, by their connection. */
  models: ReadonlyMap<string, readonly string[]>
  /** The same with what else the settings say of each. */
  knownModels: readonly OneLevel[]
  /** This person can add a connection on this page. */
  canAdd: boolean
  /** What the catalogue says of each model, by its key. Empty as long as it is not there. */
  elsewhere?: Elsewhere
}

export function RoleCard({ area, me, role, connections, timeZone, listDay, hasMainList, known, packageTests, models, knownModels, canAdd, elsewhere }: RoleCardProps) {
  const texts = useTexts()
  const { t } = texts
  const { client, voice } = useConsole()
  const id = useId()
  const [written, setKept] = useState<Edit | null>(() => keptOf(area.id, role.role))
  const [tests, setTests] = useState<ReadonlyMap<string, Test>>(new Map())
  const [running, setRunning] = useState<ReadonlySet<string>>(new Set())
  const [problem, setProblem] = useState<ApiError | Lost | 'long' | null>(null)
  const isThere = useRef(true)
  useEffect(() => {
    isThere.current = true
    return () => void (isThere.current = false)
  }, [])

  useEffect(() => {
    if (!hasCome(area.id, role.role)) return
    // after the heading of the page, which gets the focus of every page that opens
    const later = requestAnimationFrame(() => {
      const heading = document.getElementById(id)
      heading?.scrollIntoView({ block: 'start' })
      heading?.focus({ preventScroll: true })
    })
    return () => cancelAnimationFrame(later)
  }, [])

  const { setting } = role
  const number = setting?.change?.number ?? null
  const mayChange = maySee({ needs: 'settings.set' }, area.roles)
  const isOpen = mayChange && setting !== null && setting.may === 'free' && setting.waits === null && role.writes
  const saved = savedDraft(role)
  // what holds already is no change any more, also where the page was drawn anew while it was saved
  const edit = written && setting && isChanged(written.draft, setting.value) ? written : null
  const draft = edit?.draft ?? saved
  const setEdit = (next: Edit | null): void => {
    keep(area.id, role.role, next)
    setKept(next)
  }
  if (written && setting && !edit) setEdit(null)
  const change = (next: Draft): void => setEdit(isChanged(next, setting!.value) ? { draft: next, base: edit?.base ?? number } : null)
  useEffect(() => {
    if (!edit) return
    // the browser asks before it throws away what nobody has saved
    const stay = (event: BeforeUnloadEvent): void => event.preventDefault()
    window.addEventListener('beforeunload', stay)
    return () => window.removeEventListener('beforeunload', stay)
  }, [edit === null])

  useHeard(() => (edit ? t('models.unsaved') : ''))

  const lines = linesOf(draft, role, tests, running, elsewhere)
  const mayTest = maySee({ needs: role.writes ? 'models.test' : 'models.test_search' }, area.roles) && lines.length > 0
  const keys = draft.models.map((one) => testKey({ ...one, ...draft.values }))
  const test = async (): Promise<void> => {
    setProblem(null)
    setRunning(new Set(keys))
    voice.say(t('models.test.runs', { count: keys.length }))
    let trouble: typeof problem = null
    const answers = await Promise.all(
      keys.map(async (key, index): Promise<Test | null> => {
        try {
          const { state, test } = role.writes
            ? await client('models.test', { params: { area: area.id }, body: testOf(draft, index) }, { timeoutMs: 30_000 })
            : await client('models.test_search', { params: { area: area.id, role: role.role as 'embedding' | 'picture' } }, { timeoutMs: 30_000 })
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
  const isOfLevels = edit !== null && setting !== null && areOnlyLevelsChanged(edit.draft, setting.value)
  const save = edit && setting && (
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
  )
  return (
    <>
    <section aria-labelledby={id} className="min-w-0 rounded-lg border bg-paper">
      <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 px-4 pt-4 pb-2">
        <h2 id={id} tabIndex={-1} className="min-w-0 flex-1 basis-40 text-label-lg font-semibold wrap-anywhere">
          {t('models.role', { role: visible(role.role) })}
        </h2>
        {role.packages.length === 0 ? (
          <p className="text-label text-secondary">{roleUse(texts, role, hasMainList)}</p>
        ) : (
          <details className="min-w-0 text-label text-secondary">
            <summary aria-describedby={id} className="min-h-6 cursor-pointer pointer-coarse:min-h-11">{roleUse(texts, role, hasMainList)}</summary>
            <p className="wrap-anywhere">{namesIn(texts, role.packages)}</p>
          </details>
        )}
        {mayTest && (
          <Button disabled={running.size > 0} onClick={() => void test()}>
            {t(lines.length === 1 ? 'models.test' : 'models.test.all')}
          </Button>
        )}
      </div>
      {lines.length === 0 ? (
        <p className="px-4 pb-4 text-label">{t(isForPictures(role) ? 'models.none.pictures' : role.agents > 0 ? 'models.none.asked' : 'models.none')}</p>
      ) : (
        <ModelRows area={area.id} lines={lines} draft={draft} connections={connections} timeZone={timeZone} listDay={listDay} isOpen={isOpen} writes={role.writes} hasList={role.role !== 'reserve'} change={change} of={role.role} />
      )}
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 px-4 pb-4 [&>button]:justify-self-start">
        <div role="alert" className="empty:hidden">
          {problem === 'long' ? <Notice>{t('models.test.long')}</Notice> : problem instanceof Lost ? <Notice kind="bad">{t('models.test.unsure')}</Notice> : problem && <ErrorWords error={problem} />}
        </div>
        {role.pictures && (
          <p className="text-label">
            {t('models.pictures.about', { price: dollarsIn(texts.language, role.pictures.price), count: role.pictures.mostAtOnce })}
            {role.pictures.quality && ` ${t('models.pictures.quality', { quality: role.pictures.quality })}`} {t('models.pictures.tried')}
          </p>
        )}
        {isOpen && role.role !== 'reserve' && <AddModel draft={draft} connections={connections} models={models} canAdd={canAdd} change={change} />}
        {role.writes && lines.length > 0 && <Values of={id} draft={draft} role={role} connections={connections} isOpen={isOpen} change={change} />}
        {notTaken.map((sentence) => (
          <p key={sentence} className="text-label">
            {sentence}
          </p>
        ))}
        {role.writes && lines.length > 0 && <p className="text-label text-secondary">{role.agents > 0 ? t('models.values.tests', { count: role.agents }) : t('models.values.report')}</p>}
        {mayChange && !isOpen && <WhyClosed area={area.id} role={role} />}
        {!isOfLevels && save}
        {role.writes && maySee({ needs: 'proofs.list' }, area.roles) && <ProofLine area={area.id} kind="model" name={role.role} />}
        <UsedBy area={area.id} me={me.id} role={role} tests={packageTests} timeZone={timeZone} mayStart={maySee({ needs: 'models.run_tests' }, area.roles)} isUnsaved={edit !== null} known={known} />
      </div>
    </section>
    {mayHaveLevels(role) && lines.length > 0 && (
      <LevelsCard role={role} draft={draft} saved={setting?.value ?? asValue(role)} connections={connections} known={knownModels} models={models} canAdd={canAdd} isOpen={isOpen} timeZone={timeZone} change={change}>
        {isOfLevels && save}
      </LevelsCard>
    )}
    </>
  )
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
