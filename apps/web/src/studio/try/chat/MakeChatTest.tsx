/** Keeps a conversation as a test of the package (CHT-6): the person says what each answer has to hold, and it then runs with every version. */
import { useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { holdsWords } from '@nexgile/agent-spec/answer-text'
import type { ReadResult } from '@nexgile/agent-spec/files'
import { PACKAGE_LIMITS } from '@nexgile/agent-spec/schema'
import { Notice, PrimaryButton, SecondaryButton, TextField } from '../../../pages/page-parts'
import { SettingsDialog } from '../../../settings/components/SettingsDialog'
import { FOCUS } from '../../changes/parts'
import type { StudioClient } from '../../home-store'
import { usePress } from '../../meanwhile'
import { useOnce } from '../../once'
import { FIELD, LABEL } from '../../tests/parts'
import { Refused } from '../parts'
import { wordsOfTool } from '../steps'
import { TakeFiles, useTakenFiles } from '../TakeFiles'
import { tryProblem } from '../words'
import { AnswerText } from './AnswerText'
import { chatTestOf, holdsAnything, linesOf, proposedFor, readsNamed, testedTurns, type TestedTurn, type Wanted } from './chat-test'
import { turnsOf, type SeenChat } from './talk'
import { databasesOf, isWorkedOut, type MadeUpTexts, NO_ROWS, NOTHING_MADE_UP, problemOfMadeUp, problemOfWanted, proposedRows } from './test-rows'
import { MadeUpTables, RowsBack } from './TestRows'

const LONGEST_TITLE = 100

export interface MakeChatTestProps {
  client: StudioClient
  params: { orgId: string; projectId: string }
  read: ReadResult
  /** The newest version: the test becomes a new one after it. */
  version: number
  chat: SeenChat
  /** The model whose answers are kept first. */
  model: string | null
  nameOf(model: string | null): string
  title: string
  onClose(): void
  onMade(path: string): void
}

export function MakeChatTest({ client, params, read, version, chat, model: first, nameOf, title: proposed, onClose, onMade }: MakeChatTestProps) {
  const { t } = useTranslation()
  const id = useId()
  const usable = chat.models.filter((one) => testedTurns(turnsOf(chat, one)).length > 0)
  const [model, setModel] = useState(usable.includes(first) ? first : usable[0]!)
  const turns = useMemo(() => testedTurns(turnsOf(chat, model)), [chat, model])
  const [title, setTitle] = useState(proposed.slice(0, LONGEST_TITLE))
  const [changed, setChanged] = useState<ReadonlyMap<string, Wanted>>(new Map())
  const databases = useMemo(() => databasesOf(read.package.model, turns.flatMap(({ answer }) => answer.tools)), [read, turns])
  const [typed, setTyped] = useState(NOTHING_MADE_UP)
  /** Of the databases that were asked for the answers that are chosen now. */
  const madeUp: MadeUpTexts = useMemo(() => new Map([...typed].filter(([connection]) => databases.some((one) => one.connection === connection))), [typed, databases])
  const wanted = useMemo(() => new Map(turns.map((turn): [string, Wanted] => {
    const { model: of } = read.package
    const one = changed.get(`${model} ${turn.group}`) ?? proposedFor(turn, of)
    return [turn.group, isWorkedOut(of, turn.answer.tools, madeUp) ? one : { ...one, rows: NO_ROWS }]
  })), [turns, changed, model, read, madeUp])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const taken = useTakenFiles(client, params)
  const handedIn = useMemo(() => [...new Map(turns.flatMap(({ files }) => files.flatMap(({ file, name }) => (file === undefined ? [] : [[file, { id: file, name }] as const])))).values()], [turns])
  const name = title.trim() === '' ? t('studio.try.chat.new') : title.trim()
  const made = useMemo(() => chatTestOf(read.package, chat, turns, wanted, name, taken.textOf, madeUp), [read, chat, turns, wanted, name, taken.textOf, madeUp])
  const holdsNothing = [...wanted.values()].every(holdsAnything)
  /** A row that cannot be read is said at its field, and is not left out in silence. */
  const isRight = useMemo(() => [...wanted.values()].every(({ rows }) => problemOfWanted(t, rows) === null) && [...madeUp.values()].every((tables) => [...tables].every(([table, text]) => problemOfMadeUp(t, read.package.model, table, text) === null)), [t, wanted, madeUp, read])
  const once = useOnce()
  const press = usePress(tryProblem)
  const save = async () => {
    if (!made.text.ok || !isRight || taken.isReading || title.trim() === '') return
    const body = { base: version, message: t('studio.try.test.message', { title: title.trim() }).slice(0, 200), files: [{ path: made.path, content: made.text.text }], deleted: [] }
    const now = press()
    setBusy(true)
    setError(null)
    try {
      await once(body, (idempotencyKey) => client.call('studio.versions.save', { params, body }, { idempotencyKey }))
      onMade(made.path)
    } catch (caught) {
      setError(caught)
      setBusy(false)
      now.failed(caught)
    }
  }
  return (
    <SettingsDialog
      name="try-chat-test" wide="xl" scrollBody title={t('studio.try.chat.test.title')} description={<p>{t('studio.try.chat.test.about')}</p>} onClose={onClose} onSubmit={() => void save()} busy={busy}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('studio.try.test.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || taken.isReading || !made.text.ok || !isRight} data-save-test="">{t(busy ? 'studio.try.test.saving' : 'studio.try.test.save')}</PrimaryButton>
        </>
      }
    >
      <TextField id={`${id}-title`} label={t('studio.try.test.name')} dir="auto" maxLength={LONGEST_TITLE} value={title} onChange={(event) => setTitle(event.target.value)} error={title.trim() === '' ? t('studio.try.test.nameMissing') : null} />
      {usable.length > 1 && (
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={`${id}-model`} className={LABEL}>{t('studio.try.chat.test.whose')}</label>
          <select id={`${id}-model`} value={model ?? ''} disabled={busy} onChange={({ target }) => setModel(target.value === '' ? null : target.value)} className={`${FIELD} h-9 w-full max-w-sm`} data-test-model="">
            {usable.map((one) => <option key={one ?? ''} value={one ?? ''}>{nameOf(one)}</option>)}
          </select>
        </div>
      )}
      <ol role="list" className="flex min-w-0 flex-col gap-3">
        {turns.map((turn) => (
          <WantedOf key={turn.group} turn={turn} read={read} wanted={wanted.get(turn.group)!} madeUp={madeUp} disabled={busy} onChange={(next) => setChanged((now) => new Map([...now, [`${model} ${turn.group}`, isWorkedOut(read.package.model, turn.answer.tools, madeUp) ? next : { ...next, rows: (now.get(`${model} ${turn.group}`) ?? proposedFor(turn, read.package.model)).rows }]]))} />
        ))}
      </ol>
      <MadeUpTables model={read.package.model} databases={databases} texts={madeUp} disabled={busy} onChange={setTyped} />
      <p className="text-label-sm">{t('studio.try.test.personal')}</p>
      {holdsNothing && <Notice tone="info"><span data-holds-nothing="">{t('studio.try.chat.test.holdsNothing')}</span></Notice>}
      {made.tooLong.length > 0 && <Notice><span dir="auto" className="wrap-anywhere" data-too-long="">{t('studio.try.chat.test.tooLong', { names: made.tooLong.join(', ') })}</span></Notice>}
      <TakeFiles files={handedIn} taken={taken} disabled={busy} />
      {made.text.ok ? (
        <div className="flex min-w-0 flex-col gap-1">
          <p id={`${id}-file`} className="text-label-sm font-medium wrap-anywhere" data-test-path={made.path}>{made.path}</p>
          <pre dir="ltr" tabIndex={0} role="group" aria-labelledby={`${id}-file`} className={`max-h-72 min-w-0 overflow-auto rounded-md border border-border bg-sunken p-2 font-mono text-[0.75rem] leading-5 ${FOCUS}`} data-test-text="">{made.text.text}</pre>
        </div>
      ) : <Notice><span dir="auto" className="wrap-anywhere">{t('studio.try.test.impossible', { why: made.text.problem })}</span></Notice>}
      <Refused error={error} />
    </SettingsDialog>
  )
}

function WantedOf({ turn: { group, turn, text, files, answer }, read, wanted, madeUp, disabled, onChange }: { turn: TestedTurn; read: ReadResult; wanted: Wanted; madeUp: MadeUpTexts; disabled: boolean; onChange(next: Wanted): void }) {
  const { t } = useTranslation()
  const id = useId()
  const notHeld = linesOf(wanted.has).filter((line) => !holdsWords(answer.text, line))
  const held = linesOf(wanted.hasNot).filter((line) => holdsWords(answer.text, line))
  const reads = readsNamed(answer)
  const { model } = read.package
  // a table that came as a file is in no way made up, so its rows are the ones that have to come back
  const isOfDatabase = !isWorkedOut(model, answer.tools, NOTHING_MADE_UP) && wanted.rows.text === proposedRows(model, answer.tools).text
  return (
    <li className="flex min-w-0 flex-col gap-3 rounded-lg border border-border p-3 text-label" data-wanted={group}>
      <p dir="auto" className="font-semibold wrap-anywhere">{t('studio.try.chat.told.oneMessage', { number: turn, text: text || files[0]?.name })}</p>
      <div className="max-h-40 overflow-y-auto rounded-md bg-sunken p-2 text-label-sm" tabIndex={0} role="group" aria-label={t('studio.try.chat.test.answer')}><AnswerText text={answer.text} sources={answer.sources} isWritten={false} onSource={null} /></div>
      <div className="grid min-w-0 gap-3 sm:grid-cols-2">
        <Lines id={`${id}-has`} label={t('studio.try.chat.test.has')} value={wanted.has} disabled={disabled} onChange={(has) => onChange({ ...wanted, has })} note={notHeld.length > 0 ? t('studio.try.chat.test.notHeld', { words: notHeld.join(', ') }) : null} name="has" />
        <Lines id={`${id}-not`} label={t('studio.try.chat.test.hasNot')} value={wanted.hasNot} disabled={disabled} onChange={(hasNot) => onChange({ ...wanted, hasNot })} note={held.length > 0 ? t('studio.try.chat.test.held', { words: held.join(', ') }) : null} name="has-not" />
      </div>
      {reads.length > 0 && (
        <fieldset className="flex min-w-0 flex-col gap-1">
          <legend className={LABEL}>{t('studio.try.chat.test.sources')}</legend>
          {reads.map((one) => (
            <label key={one} className="flex min-h-7 min-w-0 items-center gap-2">
              <input type="checkbox" className="size-4 shrink-0 accent-accent" checked={wanted.sources.includes(one)} disabled={disabled} onChange={({ target }) => onChange({ ...wanted, sources: reads.filter((other) => (other === one ? target.checked : wanted.sources.includes(other))) })} data-wanted-source={one} />
              <span dir="auto" className="min-w-0 wrap-anywhere">{wordsOfTool(read.package.model, { kind: 'read', id: one.replace('read:', '') }).title}</span>
            </label>
          ))}
        </fieldset>
      )}
      {isWorkedOut(model, answer.tools, madeUp) && <RowsBack model={model} tools={answer.tools} rows={wanted.rows} isMadeUp={isOfDatabase} disabled={disabled} onChange={(rows) => onChange({ ...wanted, rows })} />}
    </li>
  )
}

function Lines({ id, label, value, disabled, onChange, note, name }: { id: string; label: string; value: string; disabled: boolean; onChange(value: string): void; note: string | null; name: string }) {
  const { t } = useTranslation()
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className={LABEL}>{label}</label>
      <textarea id={id} dir="auto" rows={3} maxLength={PACKAGE_LIMITS.judgeLine * 10} value={value} disabled={disabled} onChange={({ target }) => onChange(target.value)} aria-describedby={`${id}-hint`} className={`${FIELD} w-full resize-y py-1.5`} data-wanted-lines={name} />
      <p id={`${id}-hint`} className={`text-label-sm wrap-anywhere ${note ? '' : 'text-secondary'}`}>{note ?? t('studio.try.chat.test.lines')}</p>
    </div>
  )
}
