/** What a check may do beyond reading, before somebody begins it: make an index of its own, ask what costs more, or read tables that an administrator of the database has made for it. */
import { type FormEvent, useEffect, useId, useRef, useState } from 'react'
import type { CallInput } from '../api/client.ts'
import { newUuid } from '../api/names-of-requests.ts'
import { useTexts } from '../state/console.tsx'
import type { Act } from '../ui/act.tsx'
import { Button } from '../ui/Button.tsx'
import { CopyText } from '../ui/CopyText.tsx'
import { Notice } from '../ui/Notice.tsx'
import { Choices, Field } from '../ui/PageField.tsx'
import { Tick } from '../ui/Tick.tsx'
import { useFocusAfterDrawing } from '../ui/use-focus.ts'
import { WithName } from '../ui/WithName.tsx'
import type { ProofKind } from './address.ts'
import type { CanProve, Look } from './words.ts'

type Body = CallInput<'proofs.begin'>['body']

export interface BeginProofProps {
  kind: ProofKind
  can: CanProve
  /** What the last one has read, when it had tables of its own. */
  lastSchema: string | null
  act: Act<Look>
  /** Somebody has just asked for it. */
  hasFocus: boolean
  onBegin(body: Body): void
}

export function BeginProof({ kind, can: { whyOnlyReads, place, hasDear, script }, lastSchema, act, hasFocus, onBegin }: BeginProofProps) {
  const { t } = useTexts()
  const [makes, setMakes] = useState(false)
  const [costs, setCosts] = useState(false)
  const [hasTables, setTables] = useState(lastSchema !== null)
  const [schema, setSchema] = useState(lastSchema ?? script?.schema ?? '')
  const [typed, setTyped] = useState('')
  const [isMissing, setMissing] = useState(false)
  const form = useRef<HTMLFormElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const focus = useFocusAfterDrawing()
  // the same words once more are the same check: after an answer that got lost, a second press begins no second one
  const sent = useRef<{ text: string; id: string } | null>(null)
  useEffect(() => {
    if (hasFocus) heading.current?.focus()
  }, [])
  const reason = act.refused?.reason ?? null
  const [isWrongPlace, isWrongSchema] = [reason === 'not_its_place', reason === 'bad_schema']
  const toField = (field: string) => focus(() => form.current?.querySelector<HTMLElement>(`[data-field="${field}"] input`))
  useEffect(() => {
    if (isWrongPlace) toField('place')
    if (isWrongSchema) toField('schema')
  }, [act.refused])
  const send = (event: FormEvent): void => {
    event.preventDefault()
    if (act.isBusy) return
    if (makes && typed.trim() === '') {
      setMissing(true)
      return toField('place')
    }
    const body = { given: { makes, costs: hasDear && costs, schema: script !== null && hasTables ? schema.trim() : null }, place: makes ? typed : null }
    const text = JSON.stringify(body)
    if (sent.current?.text !== text) sent.current = { text, id: newUuid() }
    onBegin({ id: sent.current.id, ...body })
  }
  return (
    <form ref={form} noValidate onSubmit={send} aria-labelledby="begin" className="space-y-4 rounded-lg border bg-paper px-4 py-4">
      <h2 id="begin" ref={heading} tabIndex={-1} className="text-label-lg font-semibold">
        {t('connections.check.begin.title')}
      </h2>
      {kind === 'index' && (
        <Choices field="makes" label={t('connections.check.may')} error={null}>
          <Way isOn={!makes} name={t('connections.check.may.reads')} hint={t('proofs.reads.what')} onChoose={() => setMakes(false)} />
          <Way isOn={makes} name={t('proofs.make')} hint={t(whyOnlyReads === null ? 'proofs.make.what' : whyOnlyReads === 'only_reads' ? 'proofs.make.only_reads' : `connections.check.may.changes.${whyOnlyReads}`)} isOff={whyOnlyReads !== null} onChoose={() => setMakes(true)} />
        </Choices>
      )}
      {makes && (
        <div className="space-y-2">
          <p className="text-label wrap-anywhere"><WithName text={(place) => t('proofs.place.is', { place })} name={place} /></p>
          <Field field="place" label={t('proofs.place')} hint={t('proofs.place.what')} error={isMissing && typed.trim() === '' ? t('proofs.place.missing') : isWrongPlace ? t('proofs.no.not_its_place') : null}>
            {(shared) => <input {...shared} type="text" autoComplete="off" spellCheck={false} maxLength={2_000} aria-required value={typed} onChange={(event) => setTyped(event.target.value)} />}
          </Field>
        </div>
      )}
      {hasDear && <Tick field="costs" label={t('proofs.costs')} hint={t('proofs.costs.what')} error={null} isOn={costs} set={setCosts} />}
      {script !== null && (
        <>
          <Tick field="tables" label={t('proofs.tables')} hint={t('proofs.tables.what')} error={null} isOn={hasTables} set={setTables} />
          {hasTables && (
            <>
              <Script script={script} />
              <Field field="schema" label={t('proofs.schema')} hint={t('proofs.schema.what')} error={isWrongSchema ? t('proofs.no.bad_schema') : null}>
                {(shared) => <input {...shared} type="text" autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={100} aria-required value={schema} onChange={(event) => setSchema(event.target.value)} />}
              </Field>
            </>
          )}
        </>
      )}
      <p className="text-label text-secondary">{t('proofs.begin.what')}</p>
      <Button type="submit" look="main" disabled={act.isBusy}>
        {t('connections.check.begin')}
      </Button>
      {!isWrongPlace && !isWrongSchema && act.trouble}
    </form>
  )
}

function Way({ isOn, name, hint, isOff = false, onChoose }: { isOn: boolean; name: string; hint: string; isOff?: boolean; onChoose(): void }) {
  // a name has blanks, and the place where a hint is looked up is a list of words
  const id = useId()
  return (
    <div className="py-1">
      <label className="flex min-h-8 items-start gap-2 text-label font-medium pointer-coarse:min-h-11 pointer-coarse:items-center">
        <input type="radio" name="may" checked={isOn} disabled={isOff} aria-describedby={id} onChange={onChoose} className="mt-0.5 size-4 shrink-0" />
        <span className="min-w-0 break-words">{name}</span>
      </label>
      <p id={id} className="ps-6 text-label text-secondary">
        {hint}
      </p>
    </div>
  )
}

const SOMEBODY = 'THE_ACCOUNT_OF_THIS_CONNECTION'
/** What an administrator of the database runs before, and what takes it away again. The login of the connection can do neither. */
function Script({ script: { schema, make, drop, isReaderKnown } }: { script: NonNullable<CanProve['script']> }) {
  const { t } = useTexts()
  const copy = { label: t('proofs.script.copy'), copied: 'proofs.script.copied', notCopied: 'proofs.script.notCopied' } as const
  return (
    <div className="space-y-3 rounded-md border bg-fill-selected px-3 py-3 text-label">
      <h3 className="font-medium">{t('proofs.script')}</h3>
      <p>{t('proofs.script.what', { schema })}</p>
      {!isReaderKnown && <Notice>{t('proofs.script.reader', { somebody: SOMEBODY })}</Notice>}
      <div className="max-h-72 overflow-y-auto" tabIndex={0} role="group" aria-label={t('proofs.script')}>
        <CopyText text={asScript(make)} name={t('proofs.script')} {...copy} />
      </div>
      <details>
        <summary className="min-h-8 cursor-pointer py-1 font-medium pointer-coarse:min-h-11">{t('proofs.script.drop')}</summary>
        <div className="space-y-2 pt-2">
          <p>{t('proofs.script.drop.what')}</p>
          <CopyText text={asScript(drop)} name={t('proofs.script.drop')} {...copy} />
        </div>
      </details>
    </div>
  )
}
const asScript = (statements: readonly string[]): string => statements.map((one) => `${one};`).join('\n')
