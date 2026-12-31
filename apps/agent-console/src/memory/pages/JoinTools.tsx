/**
 * Which tool of an MCP server does which call of a memory service (REM-2, #2166). The Runtime proposes it, an administrator changes what is not right, and
 * the trial finds out whether it works and where the answers have the entries. So most of it stays folded.
 */
import { type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { ApiError } from '../../api/client.ts'
import type { TextKey } from '../../i18n/index.ts'
import { useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { visible } from '../../ui/outside.ts'
import { Field } from '../../ui/PageField.tsx'
import type { Failure } from '../../ui/ReasonDialog.tsx'
import { type CallDraft, draftOf, draftOfTool, fieldsOfTool, isNeeded, type Join, JOIN_CALLS, type JoinCall, type JoinDraft, joinOf, type JoinPlace, type Offered, placeInForm, placesOf } from '../join.ts'

/** Null: nobody has looked at the tools yet. */
export interface JoinForm {
  offered: Offered
  draft: JoinDraft
  /** What is wrong, by its place in the form. */
  wrong: ReadonlyMap<string, ReactNode>
}

/** What is missing, for the form. Null: nothing. */
export function checked(form: JoinForm, t: (key: TextKey) => string): { join: Join } | { form: JoinForm } {
  const { join, wrong } = joinOf(form.draft, form.offered.tools)
  return wrong.size === 0 ? { join } : { form: { ...form, wrong: new Map([...wrong].map(([place, key]) => [place, t(key)])) } }
}
/** What the Runtime has said about it, at the fields that it names. */
export function withAnswer(form: JoinForm, error: unknown): JoinForm {
  if (!(error instanceof ApiError)) return form
  const wrong = new Map<string, ReactNode>()
  for (const { field, message } of error.fields) {
    const place = placeInForm(field, form.draft)
    // the Runtime says it, and it speaks English
    if (place !== null && !wrong.has(place)) wrong.set(place, <span lang="en" className="wrap-anywhere">{visible(message)}</span>)
  }
  return { ...form, wrong }
}

/** `look`: asks the server for its tools. Null: something is missing for that, and the form says it. */
export function JoinTools({ form, set, look, known, failed, error }: { form: JoinForm | null; set(form: JoinForm | null): void; look(): Promise<Offered> | null; /** How they are joined now. */ known: Join | null; failed(failure: Failure): ReactNode; /** Nobody has looked at them. */ error: string | null }) {
  const { t } = useTexts()
  const [isLooking, setLooking] = useState(false)
  const [failure, setFailure] = useState<Failure | null>(null)
  const [said, setSaid] = useState<string | null>(null)
  const id = useId()
  /** Tools that come after somebody has given another address, or has closed the dialog, are nobody's any more. */
  const isHere = useRef(false)
  useEffect(() => {
    isHere.current = true
    return () => void (isHere.current = false)
  }, [])
  const lookNow = async (): Promise<void> => {
    if (isLooking) return
    const asked = look()
    if (asked === null) return
    setLooking(true)
    setFailure(null)
    setSaid(null)
    try {
      const offered = await asked
      if (!isHere.current) return
      set({ offered, draft: draftOf(offered, form ? joinOf(form.draft, form.offered.tools).join : known), wrong: new Map() })
      setSaid(t('memoryService.join.found', { count: offered.tools.length }))
    } catch (problem) {
      // nothing is changed by looking, so whoever got no answer looks again
      setFailure({ error: problem instanceof ApiError ? problem : null, reason: '', since: 0, isHeard: true })
    } finally {
      setLooking(false)
    }
  }
  const change = (call: JoinCall, next: Partial<CallDraft>, ...healed: string[]): void => {
    if (form) set({ ...form, draft: { ...form.draft, [call]: { ...form.draft[call], ...next } }, wrong: new Map([...form.wrong].filter(([place]) => !healed.includes(place) && place !== `${call}.tool`)) })
  }
  return (
    <div role="group" aria-labelledby={id} className="space-y-3">
      <div className="flex flex-wrap items-center gap-3" data-field="join">
        <p id={id} className="min-w-0 flex-1 font-semibold">
          {t('memoryService.join')}
        </p>
        <Button data-wrong={error === null ? undefined : ''} aria-describedby={error === null ? undefined : `${id}-error`} aria-disabled={isLooking} onClick={() => void lookNow()}>
          {t(isLooking ? 'memoryService.join.looks' : form ? 'memoryService.join.lookAgain' : 'memoryService.join.look')}
        </Button>
      </div>
      {error !== null && (
        <p id={`${id}-error`} className="text-label font-medium text-destructive">
          {error}
        </p>
      )}
      {/* the voice of the Console waits until a dialog is closed, so what came out is an alert too */}
      <div role="alert" className="text-label empty:hidden">
        {failure ? failed(failure) : said}
      </div>
      {form ? (
        <>
          <p className="text-label text-secondary">{t('memoryService.join.what')}</p>
          <ul className="space-y-2">
            {JOIN_CALLS.map((call) => (
              <li key={call}>
                <OneCall call={call} form={form} change={(next, ...healed) => change(call, next, ...healed)} choose={(name) => change(call, draftOfTool(call, name, form.offered, known), ...[...form.wrong.keys()].filter((place) => place.startsWith(`${call}.`)))} />
              </li>
            ))}
          </ul>
          <Words of={form.offered.words} />
        </>
      ) : (
        <p className="text-label text-secondary">{t('memoryService.join.first')}</p>
      )}
    </div>
  )
}

function OneCall({ call, form: { offered, draft, wrong }, change, choose }: { call: JoinCall; form: JoinForm; change(next: Partial<CallDraft>, ...healed: string[]): void; choose(name: string): void }) {
  const { t } = useTexts()
  const list = useId()
  const one = draft[call]
  const tool = offered.tools.find(({ name }) => name === one.tool)
  const fields = tool ? fieldsOfTool(tool, one) : []
  const isWrongIn = (part: 'give' | 'at'): boolean => [...wrong.keys()].some((place) => place.startsWith(`${call}.${part}.`))
  const plain = { spellCheck: false, autoComplete: 'off', autoCapitalize: 'none', dir: 'ltr' } as const
  return (
    <div role="group" aria-label={t(`memoryService.join.call.${call}`)} className="space-y-2 rounded-lg border border-subtle px-3 py-2">
      <Field field={`${call}.tool`} label={t(`memoryService.join.call.${call}`)} {...(!isNeeded(call) && !tool && { hint: t(`memoryService.join.without.${call as 'change' | 'read' | 'find' | 'forget'}`) })} error={wrong.get(`${call}.tool`) ?? null}>
        {(shared) => (
          <select {...shared} value={one.tool} aria-required={isNeeded(call)} onChange={(event) => choose(event.target.value)}>
            <option value="">{t(isNeeded(call) ? 'memoryService.join.tool.choose' : 'memoryService.join.tool.none')}</option>
            {offered.tools.map(({ name, problem }) => (
              <option key={name} value={name} disabled={problem !== null}>
                {visible(name)}
              </option>
            ))}
          </select>
        )}
      </Field>
      {tool?.description && <p className="line-clamp-2 text-label text-secondary wrap-anywhere">{visible(tool.description)}</p>}
      {fields.length > 0 && (
        <Folded isOpen={isWrongIn('give')} title={t('memoryService.join.fields', { count: fields.length })}>
          <datalist id={list}>
            {offered.words[call].map((word) => (
              <option key={word} value={`{${word}}`} />
            ))}
          </datalist>
          {fields.map(({ name, description, isRequired, kinds, choices }) => {
            const place = `${call}.give.${name}`
            const hint = [description && visible(description), choices && t('memoryService.join.field.choices', { choices: choices.map((some) => (typeof some === 'string' ? some : JSON.stringify(some))).join(', ') })].filter(Boolean).join(' ')
            return (
              <Field key={name} field={place} label={isRequired ? t('memoryService.join.field.required', { name: visible(name) }) : visible(name)} {...(hint && { hint })} error={wrong.get(place) ?? null}>
                {(shared) => <input {...shared} {...plain} list={list} maxLength={2_000} aria-required={isRequired} placeholder={kinds.join(', ')} value={one.give[name] ?? ''} onChange={(event) => change({ give: { ...one.give, [name]: event.target.value } }, place)} />}
              </Field>
            )
          })}
        </Folded>
      )}
      {tool && placesOf(call).length > 0 && (
        <Folded isOpen={isWrongIn('at')} title={t('memoryService.join.places')}>
          <p className="text-label text-secondary">{t('memoryService.join.places.what')}</p>
          {placesOf(call).map((at: JoinPlace) => {
            const place = `${call}.at.${at}`
            return (
              <Field key={at} field={place} label={t(`memoryService.join.place.${at}`)} error={wrong.get(place) ?? null}>
                {(shared) => <input {...shared} {...plain} maxLength={300} value={one.at[at] ?? ''} onChange={(event) => change({ at: { ...one.at, [at]: event.target.value } }, place)} />}
              </Field>
            )
          })}
        </Folded>
      )}
    </div>
  )
}

/** Something wrong in it opens it, and from then on it stays as the person has it. */
function Folded({ isOpen, title, children }: { isOpen: boolean; title: string; children: ReactNode }) {
  const [wasOpened, setOpened] = useState(false)
  return (
    <details open={wasOpened || isOpen} onToggle={(event) => setOpened(event.currentTarget.open)} className="text-label">
      <summary className="min-h-6 cursor-pointer py-0.5 font-medium pointer-coarse:min-h-11 pointer-coarse:py-2.5">{title}</summary>
      <div className="mt-2 space-y-3">{children}</div>
    </details>
  )
}

function Words({ of }: { of: Offered['words'] }) {
  const { t } = useTexts()
  const all = [...new Set(JOIN_CALLS.flatMap((call) => of[call]))]
  return (
    <Folded isOpen={false} title={t('memoryService.join.words')}>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1">
        {all.map((word) => (
          <div key={word} className="contents">
            <dt className="font-mono text-mono-ui">{`{${word}}`}</dt>
            {/* a later Runtime can have more of them */}
            <dd>{Object.hasOwn(WORDS, word) ? t(WORDS[word as keyof typeof WORDS]) : ''}</dd>
          </div>
        ))}
      </dl>
    </Folded>
  )
}
const WORDS = {
  text: 'memoryService.join.word.text',
  owner: 'memoryService.join.word.owner',
  share: 'memoryService.join.word.share',
  area: 'memoryService.join.word.area',
  memory: 'memoryService.join.word.memory',
  name: 'memoryService.join.word.name',
  id: 'memoryService.join.word.id',
  question: 'memoryService.join.word.question',
  most: 'memoryService.join.word.most',
  next: 'memoryService.join.word.next',
  page: 'memoryService.join.word.page',
  offset: 'memoryService.join.word.offset',
  at: 'memoryService.join.word.at',
  until: 'memoryService.join.word.until',
} as const satisfies Record<string, TextKey>
