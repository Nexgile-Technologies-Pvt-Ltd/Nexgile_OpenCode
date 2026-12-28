/** What one model of a list needs beside its name: its place, when it steps in, and its price. The change holds on the page, and nobody has saved it yet. */
import { useRef, useState } from 'react'
import { useConsole, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { visible } from '../../ui/outside.ts'
import { Choices, Field } from '../../ui/PageField.tsx'
import { Asking, ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { type Connection, type Draft, keyOf, MOST_MODELS, moved, type OneModel, REASONS, type StepInReason, withModel, withoutModel } from '../draft.ts'
import type { Line } from '../standing.ts'
import { whereOf } from '../words.ts'

/** As the settings take it: `3`, `2.50`. */
const PRICE = /^\d{1,9}(?:\.\d{1,9})?$/
const asPrice = (text: string): string => text.trim().replace(',', '.')

interface Written {
  when: readonly StepInReason[]
  knownAs: string
  input: string
  output: string
}
type Wrong = Partial<Record<'connection' | 'model' | 'when' | 'price', string>>

function useWritten(first: Written) {
  const { t } = useTexts()
  const [written, setWritten] = useState(first)
  const wrongOf = (): Wrong => {
    const [input, output] = [asPrice(written.input), asPrice(written.output)]
    const hasPrice = input !== '' || output !== ''
    return {
      ...(written.when.length === 0 && { when: t('models.when.missing') }),
      ...(hasPrice && !(PRICE.test(input) && PRICE.test(output)) && { price: t('models.price.wrong') }),
    }
  }
  const pricesOf = (): OneModel['prices'] | undefined => (asPrice(written.input) === '' ? undefined : { input: asPrice(written.input), output: asPrice(written.output) })
  const knownAsOf = (): string | undefined => written.knownAs.trim() || undefined
  return { written, change: (part: Partial<Written>) => setWritten({ ...written, ...part }), wrongOf, pricesOf, knownAsOf }
}

/** `listed`: what the list that comes with the Runtime says about this model. */
function PriceAndWhen({ written, change, wrong, listed, isFirst }: { written: Written; change(part: Partial<Written>): void; wrong: Wrong; listed: { input: string; output: string } | null; isFirst: boolean }) {
  const { t } = useTexts()
  return (
    <>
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
      <Choices field="price" label={t('models.price.label')} hint={listed ? t('models.price.listed', listed) : t('models.price.hint')} error={wrong.price ?? null}>
        <div className="flex flex-wrap gap-3">
          {(['input', 'output'] as const).map((name) => (
            <label key={name} className="min-w-0 flex-1 basis-32 text-label">
              <span className="mb-1 block text-secondary">{t(`models.price.${name}`)}</span>
              <input value={written[name]} inputMode="decimal" autoComplete="off" maxLength={20} aria-invalid={wrong.price !== undefined} onChange={(event) => change({ [name]: event.target.value })} className="min-h-9 w-full min-w-0 rounded-lg border border-control bg-paper px-3 py-1.5 text-label-sm pointer-coarse:min-h-11" />
            </label>
          ))}
        </div>
      </Choices>
    </>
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
  change(draft: Draft): void
  /** Where the focus goes: to the handle of the model in this place. Null: the browser gives it back. */
  close(to: number | null): void
}

export function EditModel({ draft, at, line: { one, known }, connection, hasList, change, close }: EditProps) {
  const { t } = useTexts()
  const { voice } = useConsole()
  const { written, change: write, wrongOf, pricesOf, knownAsOf } = useWritten({ when: one.when, knownAs: one.knownAs ?? '', input: one.prices?.input ?? '', output: one.prices?.output ?? '' })
  const [place, setPlace] = useState(at)
  const [wrong, setWrong] = useState<Wrong>({})
  const goesTo = useRef<number | null>(null)
  const count = draft.models.length
  const done = (): void => {
    const { prices: before, knownAs: _, ...rest } = one
    const prices = pricesOf()
    const knownAs = knownAsOf()
    // steps of the price for long texts stay, as long as nobody writes another price
    const isSamePrice = before?.input === prices?.input && before?.output === prices?.output
    goesTo.current = place
    change(moved(withModel(draft, at, { ...rest, connection: one.connection, model: one.model, ...(knownAs !== undefined && { knownAs }), when: written.when, ...(isSamePrice ? before && { prices: before } : prices && { prices }) }), at, place))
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
      {hasList ? <PriceAndWhen written={written} change={write} wrong={wrong} listed={known?.price?.from === 'list' ? known.price : null} isFirst={place === 0} /> : null}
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

export function AddModel({ draft, connections, models, canAdd, change }: { draft: Draft; connections: readonly Connection[]; models: ReadonlyMap<string, readonly string[]>; canAdd: boolean; change(draft: Draft): void }) {
  const { t } = useTexts()
  const nothing = { when: REASONS, knownAs: '', input: '', output: '' }
  const { written, change: write, wrongOf, pricesOf, knownAsOf } = useWritten(nothing)
  const [connection, setConnection] = useState(connections[0]?.name ?? '')
  const [model, setModel] = useState('')
  const [wrong, setWrong] = useState<Wrong>({})
  const isFull = draft.models.length >= MOST_MODELS
  const hasNames = hasOwnNames(connections.find(({ name }) => name === connection))
  const isReady = (): boolean => {
    const name = model.trim()
    const isThere = draft.models.some((one) => keyOf(one) === keyOf({ connection, model: name }))
    const found: Wrong = { ...(connection === '' && { connection: t('models.connection.missing') }), ...(name === '' ? { model: t('models.model.missing') } : isThere && { model: t('models.model.twice') }), ...wrongOf() }
    setWrong(found)
    return Object.keys(found).length === 0
  }
  if (connections.length === 0) return <p className="text-label">{t(canAdd ? 'models.provider.none.role' : 'models.connections.none')}</p>
  return (
    <>
      <ReasonDialog
        label={t(draft.models.length === 0 ? 'models.add.first' : 'models.add')}
        offBecause={isFull ? 'models-full' : null}
        confirmLook="main"
        title={t('models.add')}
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
          change(withModel(draft, draft.models.length, { connection, model: model.trim(), ...(knownAs !== undefined && { knownAs }), when: written.when, ...(prices && { prices }) }))
        }}
        failed={() => null}
        refresh={() => {}}
        at={null}
        said={() => t('models.taken')}
        onDone={() => {}}
      >
        <p className="text-label">{t('models.add.more')}</p>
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
        <PriceAndWhen written={written} change={write} wrong={wrong} listed={null} isFirst={draft.models.length === 0} />
      </ReasonDialog>
      {isFull && (
        <p id="models-full" className="mt-2 text-label text-secondary">
          {t('models.full', { count: MOST_MODELS })}
        </p>
      )}
    </>
  )
}
