/**
 * Who may get something for real from an area for tests, without a person being asked (docs/agents/only-a-test.md): people who know that it is a test, and
 * connections through which nobody gets anything for real. Of an area for real work nothing stands here.
 */
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { NoSettingsHere } from '../../new-parts/NoSettingsHere.tsx'
import type { ConsolePageProps } from '../../pages/index.ts'
import { SaveDraft, type SettingDraft, useSettingDraft, WhyNoForm } from '../../pages/SettingDraft.tsx'
import { useAnswer, useTexts } from '../../state/console.tsx'
import { visible } from '../../ui/outside.ts'
import { Choices, Field } from '../../ui/PageField.tsx'
import { type ConnectionToTick, connectionsToTick, draftOf, isSameDraft, problemOfDraft, type TestsReachDraft, valueOfDraft } from '../draft.ts'

type Props = Pick<ConsolePageProps, 'area' | 'me'>

export function RealPeople({ area, me }: Props) {
  if (!area.roles.includes('administrator')) return null
  return area.features?.includes('settings') ? <Form area={area} me={me} /> : area.isForTests ? <Around><NoSettingsHere area={area} /></Around> : null
}

function Around({ children }: { children: ReactNode }) {
  const { t } = useTexts()
  return (
    <section aria-labelledby="tests-reach" className="mt-8 max-w-4xl">
      <h2 id="tests-reach" className="mb-2 text-label-lg font-semibold">
        {t('testsReach.title')}
      </h2>
      <p className="mb-3 max-w-3xl text-secondary">{t('testsReach.about')}</p>
      <div className="rounded-lg border bg-paper px-4 pt-3 pb-4">{children}</div>
    </section>
  )
}

function Form({ area, me }: Props) {
  const { form, isLocked, error } = useSettingDraft<TestsReachDraft>({ area: area.id, me: me.id, name: 'testsReach', read: draftOf, isSame: isSameDraft, refresh: () => undefined })
  const { data } = useAnswer('connections.list', { params: { area: area.id } }, { waits: form === null })
  if (form) return <Around><Fields form={form} connections={data?.connections ?? null} /></Around>
  // the Runtime names this setting only in an area for tests
  return isLocked || (error !== null && area.isForTests) ? <Around><WhyNoForm isLocked={isLocked} error={error} /></Around> : null
}

function Fields({ form, connections }: { form: SettingDraft<TestsReachDraft>; connections: Parameters<typeof connectionsToTick>[0] | null }) {
  const { t } = useTexts()
  /** How often somebody wanted to save what cannot be saved. What is wrong stands there from the first time on. */
  const [tries, setTries] = useState(0)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (tries > 0) box.current?.querySelector<HTMLElement>('[aria-invalid=true]')?.focus()
  }, [tries])
  const draft = form.draft ?? form.now
  const problem = problemOfDraft(draft)
  return (
    <div ref={box}>
      <div className="space-y-5">
        <Field field="people" label={t('testsReach.people')} hint={t('testsReach.people.hint')} error={tries > 0 && problem ? t(problem.text, { line: visible(problem.line) }) : null}>
          {(shared) => <textarea {...shared} rows={3} value={draft.people} autoComplete="off" spellCheck={false} placeholder="tester@agency.com" onChange={(event) => form.change({ ...draft, people: event.target.value })} />}
        </Field>
        {connections !== null && <Ticks all={connectionsToTick(connections, [...new Set([...form.now.connections, ...draft.connections])])} draft={draft} change={form.change} />}
      </div>
      <SaveDraft
        form={form} title={t('testsReach.save.title')} valueWith={valueOfDraft} needsSecond={false} words={{ then: t('testsReach.save.then'), saved: t('testsReach.saved') }}
        onWrong={problem ? () => setTries(tries + 1) : undefined} onDone={() => setTries(0)}
      >
        <Changes was={form.now} is={draft} />
      </SaveDraft>
    </div>
  )
}

function Ticks({ all, draft, change }: { all: readonly ConnectionToTick[]; draft: TestsReachDraft; change(draft: TestsReachDraft): void }) {
  const { t } = useTexts()
  return (
    <Choices field="connections" label={t('testsReach.connections')} hint={t('testsReach.connections.hint')} error={null}>
      {all.length === 0 && <p className="text-label">{t('testsReach.connections.none')}</p>}
      {all.map(({ name, isForTests, isGone }) => (
        <label key={name} className="flex min-h-8 items-start gap-3 text-label pointer-coarse:min-h-11">
          <input
            type="checkbox" className="mt-1 size-4 shrink-0" checked={draft.connections.includes(name)}
            onChange={({ target: { checked } }) => change({ ...draft, connections: checked ? [...draft.connections, name] : draft.connections.filter((one) => one !== name) })}
          />
          <span className="min-w-0 break-words">{isGone ? t('testsReach.connections.gone', { name: visible(name) }) : isForTests ? t('testsReach.connections.forTests', { name: visible(name) }) : visible(name)}</span>
        </label>
      ))}
    </Choices>
  )
}

/** What will be different, in words. */
function Changes({ was, is }: { was: TestsReachDraft; is: TestsReachDraft }) {
  const { t } = useTexts()
  const inWords = (all: readonly string[]): string => all.map(visible).join('; ') || t('workTime.change.none')
  const [before, now] = [valueOfDraft(was), valueOfDraft(is)]
  const lines = (['people', 'connections'] as const).flatMap((name) => (inWords(before[name]) === inWords(now[name]) ? [] : [t('workTime.change', { name: t(`testsReach.${name}`), before: inWords(before[name]), now: inWords(now[name]) })]))
  return (
    <ul className="ms-4 list-disc space-y-1 text-label">
      {lines.map((text) => (
        <li key={text} className="break-words">
          {text}
        </li>
      ))}
    </ul>
  )
}
