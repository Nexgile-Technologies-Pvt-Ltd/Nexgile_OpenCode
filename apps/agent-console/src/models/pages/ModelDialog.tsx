/** What one model of a list needs beside its name: its place, when it steps in, and its price. The change holds on the page, and nobody has saved it yet. */
import { type ReactNode, useRef, useState } from 'react'
import { useConsole, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { visible } from '../../ui/outside.ts'
import { Choices, Field } from '../../ui/PageField.tsx'
import { Asking, ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { type Connection, type Draft, keyOf, MOST_MODELS, moved, type OneModel, REASONS, type StepInReason, withModel, withoutModel } from '../draft.ts'
import { dayIn, momentIn } from '../../ui/time.ts'
import type { Line } from '../standing.ts'
import { tokensIn } from '../tokens.ts'
import { amountsOf, numberIn, whereOf } from '../words.ts'

/** As the settings take it: `3`, `2.50`. */
const PRICE = /^\d{1,9}(?:\.\d{1,9})?$/
const asPrice = (text: string): string => text.trim().replace(',', '.')
/** No question of an agent is shorter: whoever writes `200` means 200,000. */
const LEAST_READ = 1_000
const INPUT = 'min-h-9 w-full min-w-0 rounded-lg border border-control bg-paper px-3 py-1.5 text-label-sm pointer-coarse:min-h-11'

interface Written {
  when: readonly StepInReason[]
  knownAs: string
  input: string
  output: string
  /** The most tokens at once, as somebody writes them. */
  reads: string
  writes: string
  sees: Sees
}
/** `list`: as the list that comes with the Runtime says. */
type Sees = 'list' | 'yes' | 'no'
type Wrong = Partial<Record<'connection' | 'model' | 'when' | 'price' | 'limits', string>>

function useWritten(first: Written) {
  const { t } = useTexts()
  const [written, setWritten] = useState(first)
  const wrongOf = (): Wrong => {
    const [input, output] = [asPrice(written.input), asPrice(written.output)]
    const hasPrice = input !== '' || output !== ''
    return {
      ...(written.when.length === 0 && { when: t('models.when.missing') }),
      ...(hasPrice && !(PRICE.test(input) && PRICE.test(output)) && { price: t('models.price.wrong') }),
      ...((Number.isNaN(tokensIn(written.reads, LEAST_READ)) || Number.isNaN(tokensIn(written.writes))) && { limits: t('models.limits.wrong') }),
    }
  }
  const pricesOf = (): OneModel['prices'] | undefined => (asPrice(written.input) === '' ? undefined : { input: asPrice(written.input), output: asPrice(written.output) })
  const knownAsOf = (): string | undefined => written.knownAs.trim() || undefined
  const seesOf = (): Pick<OneModel, 'sees'> => (written.sees === 'list' ? {} : { sees: written.sees === 'yes' })
  const limitsOf = (): Pick<OneModel, 'contextTokens' | 'maxOutputTokens'> => {
    const [contextTokens, maxOutputTokens] = [tokensIn(written.reads), tokensIn(written.writes)]
    return { ...(contextTokens !== null && { contextTokens }), ...(maxOutputTokens !== null && { maxOutputTokens }) }
  }
  return { written, change: (part: Partial<Written>) => setWritten({ ...written, ...part }), wrongOf, pricesOf, limitsOf, knownAsOf, seesOf }
}

interface PartProps {
  written: Written
  change(part: Partial<Written>): void
  wrong: Wrong
}

function When({ written, change, wrong, isFirst }: PartProps & { isFirst: boolean }) {
  const { t } = useTexts()
  return (
      <Choices field="when" label={t('models.when.label')} hint={isFirst ? t('models.when.isFirst') : t('models.when.never')} error={wrong.when ?? null}>
        {REASONS.map((reason) => (
          <label key={reason} className="flex min-h-8 items-center gap-2 text-label pointer-coarse:min-h-11">
            <input
              type="checkbox"
              className="size-4 shrink-0"
              checked={written.when.includes(reason)}
              onChange={(event) => change({ when: event.target.checked ? [...written.when, reason] : written.when.filter((one) => one !== reason) })}
            />
            {t(`models.reason.${reason}`)}
          </label>
        ))}
      </Choices>
  )
}

/** `listed`: what the list that comes with the Runtime says about this model, and of which day that list is. `saved`: who has written the price that is saved, and when. */
function Price({ written, change, wrong, listed, saved, connection }: PartProps & { listed: { input: string; output: string; day: string } | null; saved: string | null; connection: Connection | undefined }) {
  const texts = useTexts()
  const { t, language } = texts
  return (
      <Choices field="price" label={t('models.price.label')} hint={listed ? t('models.price.listed', { ...amountsOf(texts, listed), day: dayIn(language, listed.day) }) : t('models.price.hint')} error={wrong.price ?? null}>
        <div className="flex flex-wrap gap-3">
          {(['input', 'output'] as const).map((name) => (
            <label key={name} className="min-w-0 flex-1 basis-32 text-label">
              <span className="mb-1 block text-secondary">{t(`models.price.${name}`)}</span>
              <input value={written[name]} inputMode="decimal" autoComplete="off" maxLength={20} aria-invalid={wrong.price !== undefined} onChange={(event) => change({ [name]: event.target.value })} className={INPUT} />
            </label>
          ))}
        </div>
        {connection?.kind === 'azure-openai' && <p className="mt-1 text-label text-secondary">{t('models.price.azure')}</p>}
        {saved !== null && <p className="mt-1 text-label text-secondary wrap-anywhere">{saved}</p>}
      </Choices>
  )
}

/** `listed`: what the list that comes with the Runtime says about this model. */
function Limits({ written, change, wrong, listed }: PartProps & { listed: { reads: number | null; writes: number | null } | null }) {
  const { t, language } = useTexts()
  const size = (tokens: number | null): string => (tokens === null ? t('models.limits.notKnown') : numberIn(language, tokens))
  return (
    <Choices field="limits" label={t('models.limits')} hint={listed && (listed.reads !== null || listed.writes !== null) ? t('models.limits.listed', { reads: size(listed.reads), writes: size(listed.writes) }) : t('models.limits.hint')} error={wrong.limits ?? null}>
      <div className="flex flex-wrap gap-3">
        {(['reads', 'writes'] as const).map((name) => (
          <label key={name} className="min-w-0 flex-1 basis-32 text-label">
            <span className="mb-1 block text-secondary">{t(`models.limits.of.${name}`)}</span>
            <input value={written[name]} inputMode="numeric" autoComplete="off" maxLength={15} aria-invalid={wrong.limits !== undefined} onChange={(event) => change({ [name]: event.target.value })} className={INPUT} />
          </label>
        ))}
      </div>
    </Choices>
  )
}

/** `known`: what the Runtime says of the model without this field. Null: the model is new, or nobody has said it. */
function Pictures({ written, change, known }: { written: Written; change(part: Partial<Written>): void; known: boolean | null }) {
  const { t } = useTexts()
  return (
    <Field field="sees" label={t('models.sees')} hint={t('models.sees.hint')} error={null}>
      {(shared) => (
        <select {...shared} value={written.sees} onChange={(event) => change({ sees: event.target.value as Sees })}>
          <option value="list">{t(known === null ? 'models.sees.list' : known ? 'models.sees.list.yes' : 'models.sees.list.no')}</option>
          <option value="yes">{t('models.sees.yes')}</option>
          <option value="no">{t('models.sees.no')}</option>
        </select>
      )}
    </Field>
  )
}

/** Who gives a deployment a name of their own: without the vendor's name, the Runtime does not know what the model costs and can. */
const hasOwnNames = (connection: Connection | undefined, one?: OneModel): boolean => connection?.kind === 'azure-openai' || one?.knownAs !== undefined

function KnownAs({ written, change }: { written: Written; change(part: Partial<Written>): void }) {
  const { t } = useTexts()
  return (
    <Field field="known-as" label={t('models.knownAs')} hint={t('models.knownAs.hint')} error={null}>
      {(shared) => <input {...shared} value={written.knownAs} maxLength={200} autoComplete="off" spellCheck={false} dir="ltr" onChange={(event) => change({ knownAs: event.target.value })} />}
    </Field>
  )
}

interface EditProps {
  draft: Draft
  at: number
  line: Line
  connection: Connection | undefined
  hasList: boolean
  timeZone: string
  /** The day of the list of prices that comes with the Runtime. */
  listDay: string
  change(draft: Draft): void
  /** Where the focus goes: to the handle of the model in this place. Null: the browser gives it back. */
  close(to: number | null): void
}

export function EditModel({ draft, at, line: { one, known, price }, connection, hasList, timeZone, listDay, change, close }: EditProps) {
  const { t, language } = useTexts()
  const { voice } = useConsole()
  const { written, change: write, wrongOf, pricesOf, limitsOf, knownAsOf, seesOf } = useWritten({
    when: one.when, knownAs: one.knownAs ?? '', sees: one.sees === undefined ? 'list' : one.sees ? 'yes' : 'no',
    input: one.prices?.input ?? '', output: one.prices?.output ?? '', reads: String(one.contextTokens ?? ''), writes: String(one.maxOutputTokens ?? ''),
  })
  const [place, setPlace] = useState(at)
  const [wrong, setWrong] = useState<Wrong>({})
  const goesTo = useRef<number | null>(null)
  const count = draft.models.length
  // the list was asked for the name that is saved
  const ofList = written.knownAs.trim() === (known?.knownAs ?? '') ? known : null
  const changed = price?.from === 'settings' && written.input === price.input && written.output === price.output ? price.changed : null
  const savedBy = changed && t('models.price.savedBy', { who: visible(changed.by.name ?? t('shell.somebody')), at: momentIn(language, Date.parse(changed.at), timeZone) })
  const done = (): void => {
    const { prices: before, knownAs: _, sees: _before, contextTokens: _reads, maxOutputTokens: _writes, ...rest } = one
    const prices = pricesOf()
    const knownAs = knownAsOf()
    // steps of the price for long texts stay, as long as nobody writes another price
    const isSamePrice = before?.input === prices?.input && before?.output === prices?.output
    goesTo.current = place
    change(moved(withModel(draft, at, { ...rest, connection: one.connection, model: one.model, ...(knownAs !== undefined && { knownAs }), ...seesOf(), ...limitsOf(), when: written.when, ...(isSamePrice ? before && { prices: before } : prices && { prices }) }), at, place))
  }
  return (
    <Asking
      look="main"
      title={visible(one.model)}
      confirm={t('models.take')}
      reasonLabel={null}
      isReady={() => {
        const found = wrongOf()
        setWrong(found)
        return Object.keys(found).length === 0
      }}
      send={async () => done()}
      failed={() => null}
      refresh={() => {}}
      at={null}
      said={() => t('models.taken')}
      onDone={() => {}}
      close={() => close(goesTo.current)}
    >
      <p className="text-label text-secondary wrap-anywhere">
        {visible(one.connection)}: {whereOf({ t }, connection)}
      </p>
      {hasList && count > 1 && (
        <Field field="place" label={t('models.place')} hint={t('models.place.hint')} error={null}>
          {(shared) => (
            <select {...shared} value={place} onChange={(event) => setPlace(Number(event.target.value))}>
              {draft.models.map((_, index) => (
                <option key={index} value={index}>
                  {t(index === 0 ? 'models.place.first' : 'models.place.of', { place: index + 1, count })}
                </option>
              ))}
            </select>
          )}
        </Field>
      )}
      {hasList && hasOwnNames(connection, one) && <KnownAs written={written} change={write} />}
      {hasList && <When written={written} change={write} wrong={wrong} isFirst={place === 0} />}
      {hasList && <Price written={written} change={write} wrong={wrong} listed={ofList?.listed ? { ...ofList.listed, day: listDay } : null} saved={savedBy} connection={connection} />}
      {hasList && <Limits written={written} change={write} wrong={wrong} listed={ofList?.limits.listed ?? null} />}
      {hasList && <Pictures written={written} change={write} known={known?.sees?.from === 'list' ? known.sees.pictures : null} />}
      {hasList && count > 1 && (
        <Button
          look="danger"
          onClick={() => {
            // the row goes away, and this dialog with it
            change(withoutModel(draft, at))
            close(Math.min(at, count - 2))
            voice.say(t('models.removed', { model: visible(one.model) }))
          }}
        >
          {t('models.remove')}
        </Button>
      )}
    </Asking>
  )
}

interface NewProps {
  label: string
  title: string
  /** Null: it does not step in for another one, so nobody says when. */
  place: 'first' | 'later' | null
  offBecause?: string | null
  connections: readonly Connection[]
  models: ReadonlyMap<string, readonly string[]>
  canAdd: boolean
  /** Why this one cannot be taken. Null: it can. */
  problemOf(one: { connection: string; model: string }): string | null
  take(one: OneModel): void
  children?: ReactNode
}

/** Asks for a model by its connection and its name. */
export function NewModel({ label, title, place, offBecause = null, connections, models, canAdd, problemOf, take, children }: NewProps) {
  const { t } = useTexts()
  const nothing: Written = { when: REASONS, knownAs: '', input: '', output: '', reads: '', writes: '', sees: 'list' }
  const { written, change: write, wrongOf, pricesOf, limitsOf, knownAsOf, seesOf } = useWritten(nothing)
  const [connection, setConnection] = useState(connections[0]?.name ?? '')
  const [model, setModel] = useState('')
  const [wrong, setWrong] = useState<Wrong>({})
  const provider = connections.find(({ name }) => name === connection)
  const hasNames = hasOwnNames(provider)
  const isReady = (): boolean => {
    const name = model.trim()
    const problem = name === '' ? t('models.model.missing') : problemOf({ connection, model: name })
    const found: Wrong = { ...(connection === '' && { connection: t('models.connection.missing') }), ...(problem !== null && { model: problem }), ...wrongOf() }
    setWrong(found)
    return Object.keys(found).length === 0
  }
  if (connections.length === 0) return <p className="text-label">{t(canAdd ? 'models.provider.none.role' : 'models.connections.none')}</p>
  return (
    <ReasonDialog
      label={label}
      offBecause={offBecause}
      confirmLook="main"
      title={title}
      confirm={t('models.take')}
      reasonLabel={null}
      onOpen={() => {
        setWrong({})
        setModel('')
        write(nothing)
      }}
      isReady={isReady}
      send={async () => {
        const prices = pricesOf()
        const knownAs = hasNames ? knownAsOf() : undefined
        take({ connection, model: model.trim(), ...(knownAs !== undefined && { knownAs }), ...seesOf(), ...limitsOf(), when: written.when, ...(prices && { prices }) })
      }}
      failed={() => null}
      refresh={() => {}}
      at={null}
      said={() => t('models.taken')}
      onDone={() => {}}
    >
      {children}
      <Field field="connection" label={t('models.connection')} error={wrong.connection ?? null}>
        {(shared) => (
          <select {...shared} value={connection} onChange={(event) => setConnection(event.target.value)}>
            {connections.map((one) => (
              <option key={one.name} value={one.name}>
                {visible(one.name)}: {whereOf({ t }, one)}
              </option>
            ))}
          </select>
        )}
      </Field>
      <Field field="model" label={t('models.model')} hint={t('models.model.hint')} error={wrong.model ?? null}>
        {(shared) => (
          <>
            <input {...shared} value={model} list={`${shared.id}-known`} maxLength={2048} autoComplete="off" spellCheck={false} dir="ltr" onChange={(event) => setModel(event.target.value)} />
            <datalist id={`${shared.id}-known`}>
              {(models.get(connection) ?? []).map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
          </>
        )}
      </Field>
      {hasNames && <KnownAs written={written} change={write} />}
      {place !== null && <When written={written} change={write} wrong={wrong} isFirst={place === 'first'} />}
      <Price written={written} change={write} wrong={wrong} listed={null} saved={null} connection={provider} />
      <Limits written={written} change={write} wrong={wrong} listed={null} />
      <Pictures written={written} change={write} known={null} />
    </ReasonDialog>
  )
}

export function AddModel({ draft, connections, models, canAdd, change }: { draft: Draft; connections: readonly Connection[]; models: ReadonlyMap<string, readonly string[]>; canAdd: boolean; change(draft: Draft): void }) {
  const { t } = useTexts()
  const count = draft.models.length
  const isFull = count >= MOST_MODELS
  return (
    <>
      <NewModel
        label={t(count === 0 ? 'models.add.first' : 'models.add')}
        title={t('models.add')}
        place={count === 0 ? 'first' : 'later'}
        offBecause={isFull ? 'models-full' : null}
        connections={connections}
        models={models}
        canAdd={canAdd}
        problemOf={(one) => (draft.models.some((other) => keyOf(other) === keyOf(one)) ? t('models.model.twice') : null)}
        take={(one) => change(withModel(draft, count, one))}
      >
        <p className="text-label">{t('models.add.more')}</p>
      </NewModel>
      {isFull && connections.length > 0 && (
        <p id="models-full" className="mt-2 text-label text-secondary">
          {t('models.full', { count: MOST_MODELS })}
        </p>
      )}
    </>
  )
}
