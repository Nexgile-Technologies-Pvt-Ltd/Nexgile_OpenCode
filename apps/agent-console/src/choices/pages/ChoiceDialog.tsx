/** An administrator adds one of several connections to a name of a package, changes it or takes it away: a change of the setting `connectionChoices.<package>_<connection>`. */
import { type ReactNode, useRef, useState } from 'react'
import { roleTitle } from '../../alerts/shared.ts'
import { ApiError } from '../../api/client.ts'
import { kindName } from '../../connections/kind-names.ts'
import type { TextKey } from '../../i18n/index.ts'
import { Rules, type SettingButtonProps, useSending } from '../../settings/pages/SettingButtons.tsx'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { Check } from '../../ui/Check.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Choices, Field } from '../../ui/PageField.tsx'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { FEW, useFound } from '../../work/useFound.tsx'
import { type AllChoices, type ChoiceDraft, draftOf, isSameFor, keyFrom, type Problem, problemsOf, valueIn, withChoice, withoutChoice } from '../setting.ts'

const PROBLEMS: Readonly<Record<Problem, TextKey>> = { key: 'choices.key.wrong', taken: 'choices.key.taken', connection: 'choices.connection.missing', nobody: 'choices.for.nobody', role: 'choices.for.other.wrong' }

export interface ChoiceDialogProps extends SettingButtonProps {
  of: { package: string; connection: string; kind: string | null }
  /** What people call the name now: "Supplier". */
  name: string
  /** Null: a new one. */
  choice: string | null
  all: Pick<AllChoices, 'connections' | 'keys'>
}

type Wrong = Readonly<Partial<Record<'key' | 'title' | 'connection' | 'for' | 'otherRole' | 'asks', ReactNode>>>

export function ChoiceDialog({ of, name, choice, all, ...props }: ChoiceDialogProps) {
  const { area, setting, at, refresh } = props
  const texts = useTexts()
  const { t } = texts
  const { client } = useConsole()
  const sending = useSending(props, (before, now) => isSameFor(choice, valueIn(before), valueIn(now)))
  const value = valueIn(setting)
  const [draft, setDraft] = useState(() => draftOf(value, choice))
  const [wrong, setWrong] = useState<Wrong>({})
  /** The key follows the name until somebody writes one. */
  const [hasOwnKey, setOwnKey] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const change = (next: Partial<ChoiceDraft>, ...fields: Array<keyof Wrong>): void => {
    setDraft((now) => ({ ...now, ...next }))
    if (fields.length > 0) setWrong((now) => Object.fromEntries(Object.entries(now).filter(([field]) => !fields.includes(field as keyof Wrong))))
  }
  const show = (found: Wrong): void => {
    setWrong(found)
    const [first] = Object.keys(found)
    if (first) requestAnimationFrame(() => box.current?.querySelector<HTMLElement>(`[data-field="${first}"] :is(input, select)`)?.focus())
  }
  const title = choice === null ? '' : (value.choices[choice]?.title ?? choice)
  const possible = all.connections.filter(({ kind }) => of.kind === null || kind === of.kind)
  return (
    <ReasonDialog
      label={t(choice === null ? 'choices.add' : 'choices.change')}
      named={choice === null ? t('choices.add.named', { name }) : t('choices.change.named', { choice: visible(title) })}
      title={choice === null ? t('choices.add.title', { name }) : t('choices.change.title', { choice: visible(title), name })}
      confirm={t('changes.change.now')}
      confirmLook="main"
      offBecause={sending.offBecause}
      reasonLabel={t('changes.reason')}
      isForm
      onOpen={() => {
        setDraft(draftOf(value, choice))
        setOwnKey(choice !== null)
        setWrong({})
        sending.open()
      }}
      isReady={() => {
        const found = Object.fromEntries(Object.entries(problemsOf(value, choice, draft)).map(([field, problem]) => [field, t(PROBLEMS[problem])]))
        show(found)
        return Object.keys(found).length === 0
      }}
      send={(reason) => sending.send(async (replaces) => {
        try {
          return await client('settings.set', { params: { area, name: setting.name }, body: { value: { ...withChoice(value, draft) }, replaces, reason, ...sending.knows() } })
        } catch (error) {
          if (error instanceof ApiError && error.reason !== 'to_confirm') show(fromRuntime(error, draft.key))
          throw error
        }
      })}
      failed={sending.failed}
      refresh={refresh}
      at={at}
      hasArrived={sending.hasArrived}
      said={sending.said}
      onDone={refresh}
    >
      <div ref={box} className="space-y-4">
        <Rules setting={setting} />
        <Field field="title" label={t('choices.title')} hint={t('choices.title.hint')} error={wrong.title ?? null}>
          {(shared) => (
            <input
              {...shared} autoComplete="off" maxLength={200} value={draft.title}
              onChange={({ target }) => change({ title: target.value, ...(!hasOwnKey && { key: keyFrom(target.value) }) }, hasOwnKey ? 'title' : 'key')}
            />
          )}
        </Field>
        {choice === null && (
          <Field field="key" label={t('choices.key')} hint={t('choices.key.hint')} error={wrong.key ?? null}>
            {(shared) => (
              <input
                {...shared} autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={63} value={draft.key}
                onChange={({ target }) => {
                  setOwnKey(target.value !== '')
                  change({ key: target.value }, 'key')
                }}
              />
            )}
          </Field>
        )}
        <Field field="connection" label={t('choices.connection')} hint={of.kind === null ? undefined : t('choices.connection.hint', { kind: kindName(t, of.kind) })} error={wrong.connection ?? null}>
          {(shared) => (
            <select {...shared} value={draft.connection} onChange={({ target }) => change({ connection: target.value }, 'connection')}>
              <option value="">{t('choices.connection.choose')}</option>
              {draft.connection !== '' && !possible.some(({ connection }) => connection === draft.connection) && <option value={draft.connection}>{t('choices.leads.gone', { name: visible(draft.connection) })}</option>}
              {possible.map(({ connection, host }) => (
                <option key={connection} value={connection}>
                  {host === null ? visible(connection) : `${visible(connection)} (${visible(host)})`}
                </option>
              ))}
            </select>
          )}
        </Field>
        {possible.length === 0 && <p className="text-label">{t('choices.connection.none')}</p>}
        <WhoMay area={area} draft={draft} change={change} keys={all.keys} error={wrong.for ?? null} otherError={wrong.otherRole ?? null} />
        <div className="space-y-1">
          <Check label={t('choices.usual.this')} isOn={draft.isUsual} set={(isUsual) => change({ isUsual })} />
          <p className="text-label text-secondary">{t('choices.usual.hint')}</p>
        </div>
        <AtStarts area={area} package={of.package} draft={draft} known={value.starts ?? {}} change={change} />
        <Field field="asks" label={t('choices.asks')} hint={t('choices.asks.hint')} error={wrong.asks ?? null}>
          {(shared) => <input {...shared} autoComplete="off" maxLength={200} value={draft.asks} onChange={({ target }) => change({ asks: target.value }, 'asks')} />}
        </Field>
      </div>
    </ReasonDialog>
  )
}

/** What the Runtime says about one of them stands beside it, in its own words where the page has none. */
function fromRuntime({ fields }: ApiError, key: string): Wrong {
  const place = (field: string): keyof Wrong | null => {
    const rest = field.replace(/^value\./, '').split('.')
    if (rest[0] === 'title') return 'asks'
    if (rest[0] !== 'choices' || rest[1] !== key) return null
    return rest[2] === undefined ? 'key' : rest[2] === 'title' || rest[2] === 'connection' || rest[2] === 'for' ? rest[2] : null
  }
  return Object.fromEntries(fields.flatMap(({ field, message }) => {
    const at = place(field)
    return at === null ? [] : [[at, <span key={field} lang="en">{visible(message)}</span>]]
  }).toReversed())
}

interface PartProps {
  area: string
  draft: ChoiceDraft
  change(next: Partial<ChoiceDraft>, ...fields: Array<'for' | 'otherRole'>): void
}

function WhoMay({ area, draft, change, keys, error, otherError }: PartProps & { keys: AllChoices['keys']; error: ReactNode; otherError: ReactNode }) {
  const texts = useTexts()
  const { t } = texts
  const known = useAnswer('people.roles', { params: { area } })
  const roles = [...new Set([...(known.data?.roles ?? []).map(({ role }) => role), ...draft.roles])]
  const programs = [...keys, ...draft.keys.filter((id) => !keys.some((one) => one.id === id)).map((id) => ({ id, name: null }))]
  const tick = (all: readonly string[], id: string, isOn: boolean): string[] => (isOn ? [...all, id] : all.filter((one) => one !== id))
  const nameOf = ({ name }: { name: string | null }): string => (name === null ? t('choices.for.key.gone') : visible(name))
  const { found, field } = useFound(programs, { textsOf: (one) => [nameOf(one)] })
  const list = programs.length > FEW ? 'max-h-48 overflow-y-auto rounded-lg border p-2 empty:hidden' : ''
  return (
    <Choices field="for" label={t('choices.for')} hint={t('choices.for.hint')} error={error}>
      {([false, true] as const).map((isForSome) => (
        <label key={String(isForSome)} className="flex min-h-8 items-start gap-2 text-label pointer-coarse:min-h-11">
          <input type="radio" name="choice-for" className="mt-0.5 size-4 shrink-0" checked={draft.isForSome === isForSome} onChange={() => change({ isForSome }, 'for', 'otherRole')} />
          <span className="min-w-0">{t(isForSome ? 'choices.for.some' : 'choices.for.all')}</span>
        </label>
      ))}
      {draft.isForSome && (
        <div className="ms-6 mt-1 space-y-3">
          <div role="group" aria-label={t('choices.for.some.roles')}>
            <p aria-hidden className="text-label font-medium">{t('choices.for.some.roles')}</p>
            {known.data === undefined && known.error !== null && <p className="text-label text-secondary">{t('choices.for.some.unknown')}</p>}
            {roles.map((role) => <Check key={role} label={roleTitle(texts, role)} isOn={draft.roles.includes(role)} set={(isOn) => change({ roles: tick(draft.roles, role, isOn) }, 'for')} />)}
          </div>
          <Field field="otherRole" label={t('choices.for.other')} hint={t('choices.for.other.hint')} error={otherError}>
            {(shared) => <input {...shared} autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={64} value={draft.otherRole} onChange={({ target }) => change({ otherRole: target.value }, 'for', 'otherRole')} />}
          </Field>
          {programs.length > 0 && (
            <div role="group" aria-label={t('choices.for.some.keys')}>
              <p aria-hidden className="text-label font-medium">{t('choices.for.some.keys')}</p>
              {field && <div className="my-1">{field}</div>}
              {found.length === 0 && <p className="text-label">{t('shell.list.found', { count: 0 })}</p>}
              <div className={list}>
                {found.map(({ id, name }) => <Check key={id} label={nameOf({ name })} isOn={draft.keys.includes(id)} set={(isOn) => change({ keys: tick(draft.keys, id, isOn) }, 'for')} />)}
              </div>
            </div>
          )}
        </div>
      )}
    </Choices>
  )
}

/** What happens in a ready connection starts a run too, and there nobody is asked. */
function AtStarts({ area, package: from, draft, known, change }: PartProps & { package: string; known: Readonly<Record<string, string>> }) {
  const { t, language } = useTexts()
  const { data } = useAnswer('starts.list', { params: { area } })
  const apps = (data?.starts ?? []).filter((start) => start.kind === 'app' && start.package === from)
  const all = [
    ...apps.map(({ id, title, name, app }) => ({ id, title: visible(title ?? app?.what?.[language] ?? name) })),
    ...Object.keys(known).filter((id) => !apps.some((one) => one.id === id)).map((id) => ({ id, title: visible(id) })),
  ]
  if (all.length === 0) return null
  return (
    <Choices field="starts" label={t('choices.starts')} hint={t('choices.starts.hint')} error={null}>
      {all.map(({ id, title }) => (
        <Check
          key={id} label={known[id] !== undefined && known[id] !== draft.key ? t('choices.starts.other', { start: title, key: known[id] }) : title} isOn={draft.starts.includes(id)}
          set={(isOn) => change({ starts: isOn ? [...draft.starts, id] : draft.starts.filter((one) => one !== id) })}
        />
      ))}
    </Choices>
  )
}

export function TakeAway({ name, choice, ...props }: Omit<ChoiceDialogProps, 'of' | 'all' | 'choice'> & { choice: string }) {
  const { area, setting, at, refresh } = props
  const { t } = useTexts()
  const { client } = useConsole()
  const sending = useSending(props, (before, now) => isSameFor(choice, valueIn(before), valueIn(now)))
  const value = valueIn(setting)
  const title = visible(value.choices[choice]?.title ?? choice)
  const next = withoutChoice(value, choice)
  return (
    <ReasonDialog
      label={t('choices.takeAway')}
      named={t('choices.takeAway.named', { choice: title })}
      title={t('choices.takeAway.title', { choice: title, name })}
      confirm={t('choices.takeAway.now')}
      confirmLook="danger"
      offBecause={sending.offBecause}
      reasonLabel={t('changes.reason')}
      onOpen={sending.open}
      send={(reason) => sending.send((replaces) => {
        const params = { area, name: setting.name }
        // the file has choices of its own, which come back when nothing is written here
        return next === null ? client('settings.back', { params, body: { to: 0, replaces, reason } }) : client('settings.set', { params, body: { value: { ...next }, replaces, reason, ...sending.knows() } })
      })}
      failed={sending.failed}
      refresh={refresh}
      at={at}
      hasArrived={sending.hasArrived}
      said={sending.said}
      onDone={refresh}
      goesAway={!sending.waits()}
    >
      <Notice>
        <p>{t('choices.takeAway.runs')}</p>
        <p>{t('choices.takeAway.waits')}</p>
        {value.usual === choice && <p className="font-medium">{t('choices.takeAway.usual')}</p>}
        {next === null && <p className="font-medium">{t(setting.file === null ? 'choices.takeAway.last' : 'choices.takeAway.file')}</p>}
      </Notice>
    </ReasonDialog>
  )
}
