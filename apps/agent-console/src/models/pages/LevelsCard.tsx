/** Easy requests of a role at a cheaper model (MDL-3): which models, how sure one has to be, what the tests say with and without it, and what this month saved. */
import { type ReactNode, useId, useState } from 'react'
import { dollarsIn } from '../../agents/words.ts'
import { useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { FIELD } from '../../ui/field.ts'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Field } from '../../ui/PageField.tsx'
import { Pill } from '../../ui/Pill.tsx'
import { Switch } from '../../ui/Switch.tsx'
import { Cell, Row, RowName, Table } from '../../ui/Table.tsx'
import { type Connection, type Draft, keyOf, LEVELS_AS_USUAL, type LevelsOfRole, moved, type OneLevel, REASONS, type Role, underName, withModel, withValue } from '../draft.ts'
import { type LevelName, levelsAskForTests, together, withLevel, withLevels } from '../levels.ts'
import { namesIn, numberIn, problemText, secondsIn } from '../words.ts'
import { useFound } from '../../work/useFound.tsx'
import { AnswersAs } from './AnswersAs.tsx'
import { NewModel } from './ModelDialog.tsx'
import { NumberField } from './Values.tsx'

interface LevelsProps {
  role: Role
  draft: Draft
  /** As the settings write it. */
  saved: unknown
  connections: readonly Connection[]
  /** The models of the area to choose from. */
  known: readonly OneLevel[]
  models: ReadonlyMap<string, readonly string[]>
  canAdd: boolean
  isOpen: boolean
  timeZone: string
  change(draft: Draft): void
  /** What saves the change, while nothing else of the role is changed. */
  children: ReactNode
}
/** A name of a model takes up a line, and no more. */
const nameOf = ({ model }: { model: string } | undefined = { model: '' }): string => visible(model)

export function LevelsCard({ role, draft, saved, connections, known, models, canAdd, isOpen, timeZone, change, children }: LevelsProps) {
  const texts = useTexts()
  const { t, language } = texts
  const id = useId()
  /** Somebody has switched it on, and has chosen no model yet. */
  const [wantsOne, setWantsOne] = useState(false)
  const { levels } = draft.values
  const now = role.levels
  const isOn = levels ? levels.on !== false : wantsOne
  const [first] = draft.models
  const main = nameOf(first)
  if (!isOpen && !levels) return null
  const turn = (on: boolean): void => {
    if (levels) change(withLevels(draft, { on }))
    else setWantsOne(on)
  }
  const choose = (name: LevelName, one: OneLevel | null): void => {
    setWantsOne(false)
    change(withLevel(draft, name, one))
  }
  const areAsSaved = now !== null && levels !== undefined && !levelsAskForTests(withLevels(draft, { on: true }), saved)
  return (
    <section aria-labelledby={`${id} ${id}-role`} className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4 rounded-lg border bg-paper p-4 [&>button]:justify-self-start">
      <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
        <label className="flex min-w-0 flex-1 basis-64 items-center gap-3">
          {isOpen && <Switch isOn={isOn} onTurn={turn} aria-label={t('models.levels.switch', { role: visible(role.role) })} />}
          <span className="min-w-0">
            <h2 id={id} className="text-label-lg font-semibold wrap-anywhere">
              {t('models.levels')}
            </h2>
            <span id={`${id}-role`} className="block text-label text-secondary">
              {t('models.role', { role: visible(role.role) })}
              {!isOpen && ` · ${t(isOn ? 'models.levels.isOn' : 'models.levels.isOff')}`}
            </span>
          </span>
        </label>
        {now && <SavedThisMonth month={now.month} />}
      </div>
      {!levels && !isOn && <p className="text-label text-secondary">{t('models.levels.what', { model: main })}</p>}
      {(levels || isOn) && isOpen && (
        <>
          <div className="grid gap-x-3 gap-y-4 sm:grid-cols-3">
            <Field field="easy" label={t('models.levels.easy')} error={null}>
              {({ id }) => <ChooseModel id={id} value={levels?.easy ?? null} known={known} not={first} none={levels ? null : t('models.levels.choose')} onChoose={(one) => choose('easy', one)} />}
            </Field>
            <Field field="normal" label={t('models.levels.normal')} error={null}>
              {({ id }) => <ChooseModel id={id} value={first ?? null} known={known} not={levels?.easy} none={null} onChoose={(one) => one && change(withFirst(draft, one))} />}
            </Field>
            <Field field="sure" label={t('models.levels.sureFrom')} error={null}>
              {({ id, className }) => <NumberField id={id} className={className} value={levels?.sureFrom ?? LEVELS_AS_USUAL.sureFrom} least={0.5} most={1} step={0.05} digits={2} onChange={(sureFrom) => change(withLevels(draft, { sureFrom }))} />}
            </Field>
          </div>
          <NewModel
            label={t('models.levels.other')}
            title={t('models.levels.other.title')}
            place={null}
            connections={connections}
            models={models}
            canAdd={canAdd}
            problemOf={(one) => (first && keyOf(first) === keyOf(one) ? t('models.levels.other.isMain') : null)}
            take={({ when: _, ...one }) => choose('easy', one as OneLevel)}
          />
        </>
      )}
      {levels && !isOpen && (
        <dl className="flex flex-wrap gap-x-8 gap-y-2 text-label">
          {[
            [t('models.levels.easy'), nameOf(levels.easy)], [t('models.levels.normal'), main], ...(levels.hard ? [[t('models.levels.hard'), nameOf(levels.hard)]] : []),
            ...(levels.decides ? [[t('models.levels.decides'), nameOf(levels.decides)]] : []), [t('models.levels.sureFrom'), numberIn(language, levels.sureFrom ?? LEVELS_AS_USUAL.sureFrom)],
          ].map(([name, value]) => (
            <div key={name} className="min-w-0">
              <dt className="text-secondary">{name}</dt>
              <dd className="font-medium wrap-anywhere">{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {now && areAsSaved && <Problems levels={now} main={main} />}
      {now && levels && areAsSaved && <AnswerAs levels={now} draft={levels} timeZone={timeZone} choose={isOpen ? choose : null} />}
      {now && levels && (areAsSaved ? <Tests levels={now} isOn={isOn} main={main} /> : <Notice>{t('models.levels.new', { model: main })}</Notice>)}
      {!now && levels && <Notice>{t('models.levels.new', { model: main })}</Notice>}
      {now && <Month month={now.month} main={main} />}
      {levels && isOpen && <More role={role} draft={draft} known={known} change={change} choose={choose} main={main} />}
      {children}
    </section>
  )
}

/** One that stands in the list of the role comes to its first place. Another one takes the place of the first. */
function withFirst(draft: Draft, one: OneLevel): Draft {
  const at = draft.models.findIndex((other) => keyOf(other) === keyOf(one))
  return at > 0 ? moved(draft, at, 0) : withModel(draft, 0, { ...one, when: REASONS } as Draft['models'][number])
}

/** `not`: this one is chosen beside it already. `none`: what stands there for no model. Null: one has to be chosen. */
function ChooseModel({ id, value, known, not, none, onChoose }: { id: string; value: OneLevel | null; known: readonly OneLevel[]; not?: { connection: string; model: string } | undefined; none: string | null; onChoose(one: OneLevel | null): void }) {
  const others = known.filter((one) => !not || keyOf(one) !== keyOf(not))
  const all = value === null || others.some((one) => keyOf(one) === keyOf(value)) ? others : [value, ...others]
  return (
    <select id={id} value={value ? keyOf(value) : ''} onChange={(event) => onChoose(all.find((one) => keyOf(one) === event.target.value) ?? null)} className={FIELD}>
      {none !== null && <option value="">{none}</option>}
      {all.map((one) => (
        <option key={keyOf(one)} value={keyOf(one)}>
          {visible(one.model)} · {visible(one.connection)}
        </option>
      ))}
    </select>
  )
}

/** As much as a person wants to know of it: whole dollars, and cents of a small amount. */
const roughly = (language: 'en' | 'de', usd: number): string => dollarsIn(language, usd >= 10 ? String(Math.round(usd)) : usd.toFixed(2)).replace(/[.,]00$/, '')

function SavedThisMonth({ month }: { month: LevelsOfRole['month'] }) {
  const { t, language } = useTexts()
  const saved = Number(month.savedUsd)
  if (Math.abs(saved) < 0.005) return null
  return <Pill tone={saved > 0 ? 'good' : 'none'}>{t(saved > 0 ? 'models.levels.saved' : 'models.levels.lost', { amount: roughly(language, Math.abs(saved)) })}</Pill>
}

/** How the amount comes about: from the prices of the calls. */
function Month({ month: { steps, usd, normalUsd, decidesUsd }, main }: { month: LevelsOfRole['month']; main: string }) {
  const { t, language } = useTexts()
  const count = steps.easy + steps.normal + steps.hard
  if (count === 0) return null
  return (
    <p className="text-label text-secondary">
      {t('models.levels.month.steps', { count, easy: numberIn(language, steps.easy) })} {t('models.levels.month.cost', { usd: dollarsIn(language, usd), normal: dollarsIn(language, normalUsd), model: main, decides: dollarsIn(language, decidesUsd) })}
    </p>
  )
}

/** Why requests do not go where the settings send them. */
function Problems({ levels, main }: { levels: LevelsOfRole; main: string }) {
  const texts = useTexts()
  const { t } = texts
  const all = [levels.easy, levels.hard ?? [], levels.decides ?? []].flat().flatMap((one) => {
    const model = nameOf(one)
    return [
      ...(one.staysOut === 'no_price' ? [t('models.levels.noPrice', { model, main })] : []),
      ...(one.staysOut === 'not_allowed' ? [t('models.levels.notAllowed', { model, main })] : []),
      ...(one.stopped ? [t('models.levels.stopped', { who: visible(one.stopped.by ?? t('shell.somebody')), reason: visible(one.stopped.reason), model, main })] : []),
      ...(one.test?.problem ? [t('models.levels.testFailed', { model, problem: problemText(texts, one.test.problem) })] : []),
      ...one.notFor.map(({ package: pkg, agent, labels }) => t('models.levels.notFor', { agent: visible(agent ?? ''), package: visible(pkg), labels: namesIn(texts, labels), model, main })),
    ]
  })
  if (all.length === 0) return null
  return (
    <Notice kind="bad">
      {[...new Set(all)].map((one) => (
        <p key={one} className="wrap-anywhere">
          {one}
        </p>
      ))}
    </Notice>
  )
}

/** What the makers of these models call the ones that answer. The one of the role itself stands in its list. */
function AnswerAs({ levels, draft, timeZone, choose }: { levels: LevelsOfRole; draft: NonNullable<Draft['values']['levels']>; timeZone: string; choose: ((name: LevelName, one: OneLevel) => void) | null }) {
  const all = (['easy', 'hard', 'decides'] as const).flatMap((name) => {
    const [known, one] = [levels[name], draft[name]]
    return known && one && (known.version || known.moves) ? [{ name, known, one }] : []
  })
  return all.map(({ name, known, one }) => (
    <div key={name} className="min-w-0">
      <p className="text-label font-medium wrap-anywhere">{nameOf(one)}</p>
      <AnswersAs known={known} timeZone={timeZone} take={choose ? (stays) => choose(name, underName(one, stays)) : undefined} />
    </div>
  ))
}

/** The same tests with the model of the role alone, and with the levels. */
function Tests({ levels: { releases, needsTests, mayFall, hard }, isOn, main }: { levels: LevelsOfRole; isOn: boolean; main: string }) {
  const texts = useTexts()
  const { t, language } = texts
  if (!needsTests) return <p className="text-label">{t('models.levels.forTests')}</p>
  if (releases.length === 0) return <p className="text-label">{t('models.levels.nobody')}</p>
  const found = together(releases)
  const rows = found && [
    { id: 'right', name: t('models.levels.right'), said: ({ right, tests }: typeof found.with) => t('models.levels.right.of', { right: numberIn(language, right), count: tests }) },
    { id: 'cost', name: t('models.levels.cost'), said: ({ costUsd }: typeof found.with) => (costUsd === null ? t('models.levels.unknown') : dollarsIn(language, String(costUsd))) },
    ...(found.with.ms === null || found.without.ms === null ? [] : [{ id: 'time', name: t('models.levels.time'), said: ({ ms }: typeof found.with) => secondsIn(language, ms!) }]),
  ]
  const [good, others] = [releases.filter(({ why }) => why === null), releases.filter(({ why }) => why !== null)]
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
      {rows && (
        <>
          <Table label={t('models.levels.table')} columns={[{ id: 'tests', name: t('models.levels.tests') }, { id: 'alone', name: t('models.levels.alone', { model: main }) }, { id: 'both', name: t(hard ? 'models.levels.all' : 'models.levels.both') }]}>
            {rows.map(({ id, name, said }) => (
              <Row key={id}>
                <RowName>{name}</RowName>
                <Cell of="alone">{said(found.without)}</Cell>
                <Cell of="both">{said(found.with)}</Cell>
              </Row>
            ))}
          </Table>
          <p className="text-label text-secondary">{t('models.levels.tests.steps', { count: found.steps.easy + found.steps.normal + found.steps.hard, easy: numberIn(language, found.steps.easy) })}</p>
        </>
      )}
      {good.length > 0 && <p className="text-label wrap-anywhere">{t(isOn ? 'models.levels.works' : 'models.levels.wouldWork', { packages: namesIn(texts, good.map((one) => one.package)) })}</p>}
      {others.length > 0 && (
        <Notice title={t(good.length === 0 ? 'models.levels.none' : 'models.levels.notAll', { model: main })}>
          <ul className="list-disc space-y-1 ps-5">
            {others.map(({ package: name, version, why }) => (
              <li key={`${name} ${version}`} className="wrap-anywhere">
                {visible(name)} {visible(version)}: {t(`models.levels.why.${why!}`, { most: numberIn(language, mayFall) })}
              </li>
            ))}
          </ul>
        </Notice>
      )}
    </div>
  )
}

/** What most areas never change. */
function More({ role, draft, known, change, choose, main }: { role: Role; draft: Draft; known: readonly OneLevel[]; change(draft: Draft): void; choose(name: LevelName, one: OneLevel | null): void; main: string }) {
  const { t } = useTexts()
  const { hard, decides, mayFall = LEVELS_AS_USUAL.mayFall, notFor = [] } = draft.values.levels!
  const [first] = draft.models
  const agents = [...new Set([...notFor, ...role.agentIds])].toSorted()
  const { found, field } = useFound(agents, { textsOf: (agent) => [agent] })
  return (
    <details className="text-label">
      <summary className="cursor-pointer font-medium pointer-coarse:py-2">{t('models.levels.more')}</summary>
      <div className="mt-3 grid grid-cols-[minmax(0,1fr)] gap-4">
        <p className="text-secondary">{t('models.levels.what', { model: main })}</p>
        <div className="grid gap-x-3 gap-y-4 sm:grid-cols-2">
          <Field field="hard" label={t('models.levels.hard')} error={null}>
            {({ id }) => <ChooseModel id={id} value={hard ?? null} known={known} not={first} none={t('models.levels.hard.none', { model: main })} onChoose={(one) => choose('hard', one)} />}
          </Field>
          <Field field="decides" label={t('models.levels.decides')} error={null}>
            {({ id }) => <ChooseModel id={id} value={decides ?? null} known={known} none={t('models.levels.decides.none')} onChoose={(one) => choose('decides', one)} />}
          </Field>
        </div>
        <label className="flex flex-wrap items-center gap-2">
          <span>{t('models.levels.mayFall.before')}</span>
          <NumberField label={t('models.levels.mayFall.label')} value={mayFall} least={0} most={100} step={1} onChange={(value) => change(withLevels(draft, { mayFall: value }))} />
          <span>{t('models.levels.mayFall.after')}</span>
        </label>
        {agents.length > 0 && (
          <fieldset>
            <legend className="font-medium">{t('models.levels.notFor.label', { model: main })}</legend>
            {field && <div className="my-1">{field}</div>}
            {found.length === 0 && <p>{t('shell.list.found', { count: 0 })}</p>}
            <div className="max-h-60 overflow-y-auto">
              {found.map((agent) => (
                <label key={agent} className="flex min-h-8 items-center gap-2 pointer-coarse:min-h-11">
                  <input
                    type="checkbox"
                    className="size-4 shrink-0"
                    checked={notFor.includes(agent)}
                    onChange={(event) => {
                      const next = event.target.checked ? [...notFor, agent].toSorted() : notFor.filter((one) => one !== agent)
                      change(withLevels(draft, { notFor: next.length === 0 ? undefined : next } as Parameters<typeof withLevels>[1]))
                    }}
                  />
                  <span className="min-w-0 wrap-anywhere">{visible(agent)}</span>
                </label>
              ))}
            </div>
          </fieldset>
        )}
        <Button className="justify-self-start" onClick={() => change(withValue(draft, 'levels', undefined))}>
          {t('models.levels.remove')}
        </Button>
      </div>
    </details>
  )
}
