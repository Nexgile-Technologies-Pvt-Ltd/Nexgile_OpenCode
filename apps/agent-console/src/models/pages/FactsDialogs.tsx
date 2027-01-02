/** Writes down what the area knows about a model, changes it, and forgets it. It is a setting of the area, so each change has a reason and stands in the list of changes. */
import { useRef, useState } from 'react'
import type { Answer } from '../../api/client.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { Refused } from '../../settings/pages/Refused.tsx'
import { type SettingButtonProps, useSending } from '../../settings/pages/SettingButtons.tsx'
import type { Setting } from '../../settings/words.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Choices, Field } from '../../ui/PageField.tsx'
import { type Failure, ReasonDialog } from '../../ui/ReasonDialog.tsx'
import type { ConnectionOfCatalogue, ModelOfCatalogue } from '../catalogue.ts'
import { type FactsDraft, factsDraft, factsName, type FactsProblem, factsValue, type FactsWrong, type Said } from '../facts.ts'
import { OF_PRICES } from '../price-words.ts'

const PREFIX = 'modelFacts.'
const INPUT = 'min-h-9 w-full min-w-0 rounded-lg border border-control bg-paper px-3 py-1.5 text-label-sm pointer-coarse:min-h-11'
const EMPTY = { connection: '', model: '', facts: null }

export interface FactsSettings extends Omit<SettingButtonProps, 'setting' | 'area'> {
  area: AreaOfMe
  /** All settings of the area. */
  settings: readonly Setting[]
}

interface FieldsProps {
  draft: FactsDraft
  wrong: FactsWrong | null
  change(part: Partial<FactsDraft>): void
  /** To choose from, for a model that no list has. */
  connections?: readonly ConnectionOfCatalogue[]
}

function FactsFields({ draft, wrong, change, connections }: FieldsProps) {
  const { t } = useTexts()
  const problem = wrong?.problem ?? null
  const errorOf = (field: FactsProblem, text: string): string | null => (problem === field ? text : null)
  const pair = (names: ReadonlyArray<'input' | 'output' | 'reads' | 'writes'>, labels: readonly string[], isWrong: (name: string) => boolean) => (
    <div className="flex flex-wrap gap-3">
      {names.map((name, index) => (
        <label key={name} className="min-w-0 flex-1 basis-32 text-label">
          <span className="mb-1 block text-secondary">{labels[index]}</span>
          <input value={draft[name]} inputMode={index < 2 && names[0] === 'input' ? 'decimal' : 'numeric'} autoComplete="off" maxLength={20} aria-invalid={isWrong(name)} onChange={(event) => change({ [name]: event.target.value })} className={INPUT} />
        </label>
      ))}
    </div>
  )
  return (
    <>
      <p className="text-label text-secondary">{t('models.facts.what')}</p>
      {problem === 'nothing' && (
        <Notice kind="bad">
          <p role="alert">{t('models.facts.missing')}</p>
        </Notice>
      )}
      {connections && (
        <>
          <Field field="connection" label={t('models.choose.of.provider')} error={null}>
            {(shared) => (
              <select {...shared} value={draft.connection} onChange={(event) => change({ connection: event.target.value })}>
                {connections.map(({ name }) => (
                  <option key={name} value={name}>
                    {visible(name)}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field field="model" label={t('models.model')} hint={t('models.model.hint')} error={errorOf('model', t('models.model.missing'))}>
            {(shared) => <input {...shared} value={draft.model} maxLength={2048} autoComplete="off" spellCheck={false} dir="ltr" onChange={(event) => change({ model: event.target.value })} />}
          </Field>
        </>
      )}
      <Choices field="price" label={t('models.price.label')} error={wrong?.prices ? t(OF_PRICES[wrong.prices.why]) : null}>
        {pair(['input', 'output'], [t('models.price.input'), t('models.price.output')], (name) => wrong?.prices?.at.some((one) => one === name) ?? false)}
      </Choices>
      <Choices field="limits" label={t('models.limits')} error={errorOf('limits', t('models.limits.wrong'))}>
        {pair(['reads', 'writes'], [t('models.limits.of.reads'), t('models.limits.of.writes')], () => problem === 'limits')}
      </Choices>
      <div className="grid gap-4 sm:grid-cols-3">
        {([['tools', 'models.facts.tools'], ['sees', 'models.sees'], ['streams', 'models.facts.streams']] as const).map(([name, label]) => (
          <Field key={name} field={name} label={t(label)} error={null}>
            {(shared) => (
              <select {...shared} value={draft[name]} onChange={(event) => change({ [name]: event.target.value as Said })}>
                <option value="unsaid">{t('models.facts.unsaid')}</option>
                <option value="yes">{t('models.choose.yes')}</option>
                <option value="no">{t('models.choose.no')}</option>
              </select>
            )}
          </Field>
        ))}
      </div>
      <Field field="ends" label={t('models.facts.ends')} hint={t('models.facts.ends.hint')} error={errorOf('ends', t('models.facts.ends.wrong'))}>
        {(shared) => <input {...shared} type="date" value={draft.ends} onChange={(event) => change({ ends: event.target.value })} />}
      </Field>
      <Field field="instead" label={t('models.facts.instead')} error={null}>
        {(shared) => <input {...shared} value={draft.instead} maxLength={2048} autoComplete="off" spellCheck={false} dir="ltr" onChange={(event) => change({ instead: event.target.value })} />}
      </Field>
    </>
  )
}

/** The fields of a dialog, and what is wrong with them. `before`: what is saved now. */
function useFacts(before: unknown) {
  const [draft, setDraft] = useState<FactsDraft>(() => factsDraft(EMPTY))
  const [wrong, setWrong] = useState<FactsWrong | null>(null)
  const box = useRef<HTMLDivElement>(null)
  return {
    draft, wrong, box,
    begin(first: FactsDraft): void {
      setDraft(first)
      setWrong(null)
    },
    change: (part: Partial<FactsDraft>): void => setDraft((now) => ({ ...now, ...part })),
    isReady(): boolean {
      const found = factsValue(draft, before)
      setWrong('problem' in found ? found : null)
      if (!('problem' in found)) return true
      const field = found.problem === 'nothing' ? 'price' : found.problem
      box.current?.querySelectorAll<HTMLElement>(`[data-field="${field}"] :is(input, select)`)[found.prices?.at[0] === 'output' ? 1 : 0]?.focus()
      return false
    },
    value(): unknown {
      const found = factsValue(draft, before)
      return 'value' in found ? found.value : null
    },
  }
}

interface NewFactsProps extends FactsSettings {
  /** Null: a model that no list has. */
  model: ModelOfCatalogue | null
  connections: readonly ConnectionOfCatalogue[]
  /** Whether the catalogue has it already. */
  isKnown(one: { connection: string; model: string }): boolean
}

/** The first thing that the area says about a model. */
export function NewFacts({ area, me, settings, proposals, at, refresh, model, connections, isKnown }: NewFactsProps) {
  const { t } = useTexts()
  const { client } = useConsole()
  const form = useFacts(null)
  const [isThere, setThere] = useState(false)
  const sent = useRef<string | null>(null)
  const state = useRef<Answer<'settings.set'>['state']>('changed')
  const isMine = (one: { by: { id: string }; reason: string }, reason: string): boolean => one.by.id === me && one.reason === reason
  return (
    <ReasonDialog
      label={t(model ? 'models.facts.change' : 'models.facts.add')}
      title={model ? t('models.facts.change.title', { model: visible(model.model) }) : t('models.facts.add.title')}
      confirm={t('models.facts.now')}
      confirmLook="main"
      reasonLabel={t('changes.reason')}
      isForm
      onOpen={() => {
        setThere(false)
        form.begin(factsDraft(model ?? { ...EMPTY, connection: connections[0]?.name ?? '' }))
      }}
      isReady={() => {
        const isDouble = model === null && isKnown({ connection: form.draft.connection, model: form.draft.model.trim() })
        setThere(isDouble)
        return form.isReady() && !isDouble
      }}
      send={async (reason) => {
        // a name that an entry had once has a history, which this one does not go on with
        sent.current = `${PREFIX}${factsName(form.draft.model, new Set(settings.flatMap(({ name }) => (name.startsWith(PREFIX) ? [name.slice(PREFIX.length)] : []))))}`
        state.current = (await client('settings.set', { params: { area: area.id, name: sent.current }, body: { value: form.value(), replaces: null, reason } })).state
      }}
      failed={(failure) => (failure.error?.reason === 'behind' ? <Notice kind="bad">{t('models.facts.taken')}</Notice> : <Refused failure={failure} />)}
      refresh={refresh}
      at={at}
      hasArrived={({ reason }: Failure) => {
        const waits = proposals.some((one) => one.name === sent.current && isMine(one, reason))
        if (waits) state.current = 'waits'
        return waits || settings.some(({ name, change }) => name === sent.current && change !== null && isMine(change, reason))
      }}
      said={() => t(state.current === 'waits' ? 'changes.said.waits' : 'models.facts.saved')}
      onDone={refresh}
      goesAway={model !== null}
    >
      <div ref={form.box} className="space-y-4">
        {isThere && (
          <Notice kind="bad">
            <p role="alert">{t('models.facts.known')}</p>
          </Notice>
        )}
        <FactsFields draft={form.draft} wrong={form.wrong} change={form.change} {...(model === null && { connections })} />
      </div>
    </ReasonDialog>
  )
}

interface OneFactsProps extends FactsSettings {
  model: ModelOfCatalogue
  setting: Setting
}

/** Another value of what is written down already. */
export function ChangeFacts({ model, setting, area, settings: _, ...rest }: OneFactsProps) {
  const { t } = useTexts()
  const { client } = useConsole()
  const { refresh, at } = rest
  const sending = useSending({ ...rest, area: area.id, setting })
  const form = useFacts(model.facts?.value)
  return (
    <ReasonDialog
      label={t('changes.change')}
      title={t('models.facts.change.title', { model: visible(model.model) })}
      confirm={t('models.facts.now')}
      offBecause={sending.offBecause}
      confirmLook="main"
      reasonLabel={t('changes.reason')}
      isForm
      onOpen={() => {
        form.begin(factsDraft(model))
        sending.open()
      }}
      isReady={form.isReady}
      send={(reason) => sending.send((replaces) => client('settings.set', { params: { area: area.id, name: setting.name }, body: { value: form.value(), replaces, reason } }))}
      failed={sending.failed}
      refresh={refresh}
      at={at}
      hasArrived={sending.hasArrived}
      said={() => (sending.waits() ? t('changes.said.waits') : t('models.facts.saved'))}
      onDone={refresh}
    >
      <div ref={form.box} className="space-y-4">
        <FactsFields draft={form.draft} wrong={form.wrong} change={form.change} />
      </div>
    </ReasonDialog>
  )
}

/** Only for what was written down in the Console: what stands in the settings file is taken away there. */
export function ForgetFacts({ model, setting, area, settings: _, ...rest }: OneFactsProps) {
  const { t } = useTexts()
  const { client } = useConsole()
  const { refresh, at } = rest
  const sending = useSending({ ...rest, area: area.id, setting })
  return (
    <ReasonDialog
      label={t('models.facts.takeAway')}
      title={t('models.facts.takeAway.title', { model: visible(model.model) })}
      confirm={t('models.facts.takeAway.now')}
      offBecause={sending.offBecause}
      confirmLook="danger"
      leave={t('changes.back.leave')}
      reasonLabel={t('changes.reason')}
      onOpen={sending.open}
      send={(reason) => sending.send((replaces) => client('settings.back', { params: { area: area.id, name: setting.name }, body: { to: 0, replaces, reason } }))}
      failed={sending.failed}
      refresh={refresh}
      at={at}
      hasArrived={sending.hasArrived}
      said={() => (sending.waits() ? t('changes.said.waits') : t('models.facts.takeAway.done'))}
      onDone={refresh}
      goesAway
    >
      <p className="text-label">{t('models.facts.takeAway.more')}</p>
    </ReasonDialog>
  )
}
