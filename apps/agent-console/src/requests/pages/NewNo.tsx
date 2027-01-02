/**
 * An operator notes that somebody has said no to what agents do with them: to what, and by which addresses and numbers agents know them again. Or that somebody
 * has died, with the letter that says it: what stands there by which the systems of the company may know them is filled in.
 */
import { type FormEvent, useEffect, useRef, useState } from 'react'
import { useSend } from '../../inbox/use-send.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { useAnswer, useConsole, usePlace, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { ErrorNotice } from '../../ui/ErrorNotice.tsx'
import { FIELD } from '../../ui/field.ts'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { KnownPart, Page } from '../../ui/Page.tsx'
import { Choices } from '../../ui/PageField.tsx'
import { visible } from '../../ui/outside.ts'
import { dayIn } from '../../ui/time.ts'
import { useFocusAfterDrawing } from '../../ui/use-focus.ts'
import { pathToRequest, pathToRequests } from '../asked.ts'
import { askIn } from '../ask-paths.ts'
import { askName } from '../may-have-asked.ts'
import { type Mark, MARK_KINDS, marksOf, MOST_MARKS, NO_TO, noMeantBy, type NoTo, pathToNoes } from '../said-no.ts'
import { Over, Words } from './MayHaveAsked.tsx'
import { mayNote } from './RequestList.tsx'

export function NewNo({ area }: { area: AreaOfMe }) {
  const { t } = useTexts()
  const { address } = useConsole()
  usePlace()
  const asked = address.query().get('request') ?? ''
  const request = /^[1-9]\d{0,8}$/.test(asked) ? Number(asked) : null
  const ask = askIn(address.query())
  if (ask !== null) return (
    <Page title={t('requests.died.title')} above={<Link to={pathToRequests(area.id)} className="mb-3 inline-block text-label underline underline-offset-2">{t('requests.title')}</Link>}><OfLetter key={ask} area={area} ask={ask} /></Page>
  )
  const back = request === null ? { to: pathToNoes(area.id), text: t('requests.agents.title') } : { to: pathToRequest(area.id, request), text: t('requests.number', { number: String(request) }) }
  return (
    <Page title={t('requests.agents.add')} above={<Link to={back.to} className="mb-3 inline-block text-label underline underline-offset-2">{back.text}</Link>}>
      {!mayNote(area) ? <Notice>{t('requests.notYours')}</Notice> : request === null ? <Form area={area} request={null} what={null} marks={[]} /> : <OfRequest area={area} request={request} />}
    </Page>
  )
}

/** The request knows mostly what is meant, and an address of them. */
function OfRequest({ area, request }: { area: AreaOfMe; request: number }) {
  const known = useAnswer('person_requests.get', { params: { area: area.id, request } })
  return <KnownPart known={known}>{known.data && <Form area={area} request={request} what={noMeantBy(known.data.what)} marks={marksOf(known.data)} />}</KnownPart>
}

/** What a letter says by which they may be known. The address from which it came is mostly the one of the family, so nothing but a number stands in the form at once. */
function OfLetter({ area, ask }: { area: AreaOfMe; ask: string }) {
  const { t, language } = useTexts()
  const known = useAnswer('person_asks.get', { params: { area: area.id, ask } })
  const letter = known.data
  const marks = letter?.marks ?? []
  return (
    <KnownPart known={known} isSecond>
      {letter && (
        <>
          <section aria-label={askName(t, letter)} className="mb-5 max-w-3xl rounded-lg border px-4 py-3">
            <p className="text-label text-secondary">{t('requests.may.letter', { day: dayIn(language, letter.came) })}</p>
            <Words area={area.id} ask={letter} />
          </section>
          {letter.asks !== 'died' ? <Notice>{t('requests.died.notThis')}</Notice> : letter.saidNo !== null ? <Notice><Link to={pathToNoes(area.id)} className="underline underline-offset-2">{t('requests.died.noted', { number: String(letter.saidNo) })}</Link></Notice> :
            letter.state !== 'open' ? <Notice>{t('requests.died.notOpen')}</Notice> : !mayNote(area) ? <Notice>{t('requests.notYours')}</Notice> : (
              <Form area={area} request={null} ask={ask} what="died" marks={marks.filter(({ kind }) => kind === 'number')} more={marks.filter(({ kind }) => kind !== 'number')} />
            )}
        </>
      )}
    </KnownPart>
  )
}

interface Line extends Mark { key: number }
type Wrong = { what?: string; marks: Readonly<Record<number, string>> }
const NOTHING_WRONG: Wrong = { marks: {} }

/** `ask`: the letter that says that they have died. `more`: what stands in it, too, and may be of somebody else. */
function Form({ area, request, ask = null, what: meant, marks: first, more = [] }: { area: AreaOfMe; request: number | null; ask?: string | null; what: NoTo | null; marks: readonly Mark[]; more?: ReadonlyArray<Mark & { isWriter: boolean }> }) {
  const { t } = useTexts()
  const { client, address, voice } = useConsole()
  const form = useRef<HTMLFormElement>(null)
  const focusOn = useFocusAfterDrawing()
  const [what, setWhat] = useState(meant)
  const [lines, setLines] = useState<readonly Line[]>(() => (first.length === 0 ? [{ kind: 'email', is: '' } as const] : first).map((mark, key) => ({ ...mark, key })))
  const nextKey = useRef(MOST_MARKS + 1)
  const [wrong, setWrong] = useState<Wrong>(NOTHING_WRONG)
  const { state, send } = useSend(async () => {})
  const sent = useRef<readonly Line[]>([])
  const toField = (key: number): void => focusOn(() => form.current?.querySelector<HTMLElement>(`[data-mark="${key}"] input`))
  const say = (problems: Wrong): void => {
    setWrong(problems)
    const line = lines.find(({ key }) => problems.marks[key] !== undefined)
    if (problems.what !== undefined) focusOn(() => form.current?.querySelector<HTMLElement>('[data-field="what"] input'))
    else if (line) toField(line.key)
  }
  useEffect(() => {
    if (state.kind !== 'error') return
    const { reason, fields } = state.error
    const place = fields.map(({ field }) => /^marks\.(\d+)\./.exec(field)?.[1]).find((one) => one !== undefined)
    const line = place === undefined ? undefined : sent.current[Number(place)]
    if (line) say({ marks: { [line.key]: reason === 'no_country' || reason === 'too_short' ? t(`requests.agents.wrong.${reason}`) : t(`requests.agents.wrong.${line.kind}`) } })
  }, [state])
  const change = (key: number, more: Partial<Mark>): void => {
    setLines((all) => all.map((line) => (line.key === key ? { ...line, ...more } : line)))
    setWrong(({ what: of, marks }) => ({ ...(of !== undefined && { what: of }), marks: Object.fromEntries(Object.entries(marks).filter(([one]) => Number(one) !== key)) }))
  }
  const submit = (event: FormEvent): void => {
    event.preventDefault()
    const written = lines.filter(({ is }) => is.trim() !== '')
    const problems: Wrong = { ...(what === null && { what: t('requests.agents.wrong.what') }), marks: written.length === 0 ? { [lines[0]!.key]: t('requests.agents.wrong.empty') } : {} }
    if (problems.what !== undefined || written.length === 0) return say(problems)
    setWrong(NOTHING_WRONG)
    sent.current = written
    void send(() => client('said_no.add', { params: { area: area.id }, body: { what: what!, request, ...(ask !== null && { ask }), marks: written.map(({ kind, is }) => ({ kind, is: is.trim() })) } }), ({ number, isNew }) => {
      voice.say(t(isNew ? 'requests.agents.added' : 'requests.agents.there', { number: String(number) }))
      address.go(ask !== null ? pathToRequests(area.id) : request === null ? pathToNoes(area.id) : pathToRequest(area.id, request))
    })
  }
  const isOver = state.kind === 'error' && state.error.reason === 'ask_over'
  const left = more.filter((one) => !lines.some(({ is }) => is.trim().toLowerCase() === one.is.toLowerCase()))
  /** In the place of an empty line, so nobody has to take that one away. */
  const take = ({ kind, is }: Mark): void => {
    const empty = lines.find((line) => line.is.trim() === '')
    const key = empty?.key ?? nextKey.current++
    setLines(empty ? lines.map((line) => (line === empty ? { key, kind, is } : line)) : [...lines, { key, kind, is }])
    setWrong(NOTHING_WRONG)
    toField(key)
  }
  const isNamed = state.kind === 'error' && Object.keys(wrong.marks).length > 0
  return (
    <form ref={form} onSubmit={submit} noValidate aria-label={t(ask === null ? 'requests.agents.add' : 'requests.died.note')} className="max-w-3xl space-y-5 rounded-lg border bg-paper px-4 py-4">
      {ask !== null ? <p className="text-label">{t('requests.agents.what.died.more')}</p> : <Choices field="what" label={t('requests.agents.what.question')} error={wrong.what ?? null}>
        {NO_TO.map((one) => (
          <label key={one} className="flex min-h-8 items-start gap-2 py-1 text-label pointer-coarse:min-h-11">
            <input type="radio" name="what" className="mt-0.5 size-4 shrink-0" checked={what === one} onChange={() => { setWhat(one); setWrong(({ marks }) => ({ marks })) }} />
            <span className="min-w-0 break-words">{t(`requests.agents.what.${one}`)}<span className="block text-secondary">{t(`requests.agents.what.${one}.more`)}</span></span>
          </label>
        ))}
      </Choices>}
      <Choices field="marks" label={t(ask === null ? 'requests.agents.marks' : 'requests.died.marks')} hint={t('requests.agents.marks.more')} error={null}>
        <ul className="space-y-3">
          {lines.map(({ key, kind, is }, index) => {
            const problem = wrong.marks[key]
            return (
              <li key={key} data-mark={String(key)}>
                <div className="flex flex-wrap items-center gap-2">
                  <select aria-label={t('requests.agents.mark.kind', { place: String(index + 1) })} value={kind} onChange={(event) => change(key, { kind: event.target.value as Mark['kind'] })} className={`${FIELD} w-auto basis-52 max-sm:basis-full`}>
                    {MARK_KINDS.map((one) => <option key={one} value={one}>{t(`requests.agents.mark.${one}`)}</option>)}
                  </select>
                  <input
                    aria-label={t('requests.agents.mark.is', { place: String(index + 1) })} aria-invalid={problem !== undefined} aria-describedby={problem === undefined ? undefined : `mark-${key}-error`}
                    dir="auto" maxLength={320} autoComplete="off" spellCheck={false} value={is} onChange={(event) => change(key, { is: event.target.value })} className={`${FIELD} min-w-0 flex-1 basis-60`}
                  />
                  {lines.length > 1 && (
                    <Button aria-label={t('requests.agents.mark.away.named', { place: String(index + 1) })} onClick={() => { setLines(lines.filter((line) => line.key !== key)); toField((lines[index + 1] ?? lines[index - 1]!).key) }}>{t('requests.agents.mark.away')}</Button>
                  )}
                </div>
                {problem !== undefined && <p id={`mark-${key}-error`} className="mt-1 text-label font-medium text-destructive">{problem}</p>}
              </li>
            )
          })}
        </ul>
        {lines.length < MOST_MARKS && (
          <Button className="mt-3" onClick={() => { const key = nextKey.current++; setLines([...lines, { key, kind: lines.at(-1)!.kind, is: '' }]); toField(key) }}>{t('requests.agents.mark.more')}</Button>
        )}
      </Choices>
      {left.length > 0 && lines.length < MOST_MARKS && (
        <div data-in-letter>
          <p className="text-label font-medium">{t('requests.died.also')}</p>
          <p className="text-label text-secondary">{t('requests.died.also.more')}</p>
          <ul className="mt-2 space-y-2">
            {left.map((one) => (
              <li key={one.is} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="min-w-0 text-label"><bdi className="break-all">{visible(one.is)}</bdi>{one.isWriter && <span className="text-secondary"> ({t('requests.died.writer')})</span>}</span>
                <Button aria-label={t('requests.died.take.named', { is: visible(one.is) })} onClick={() => take(one)}>{t('requests.died.take')}</Button>
              </li>
            ))}
          </ul>
        </div>
      )}
      <Button type="submit" look="main" disabled={state.kind === 'sends'}>{t('requests.agents.save')}</Button>
      {state.kind === 'unsure' && <div role="alert"><Notice kind="bad" title={t('requests.agents.unsure')} /></div>}
      {state.kind === 'error' && !isNamed && (isOver ? <Over /> : <ErrorNotice error={state.error} />)}
      <p className="text-label text-secondary">{t('requests.agents.save.more')}</p>
    </form>
  )
}
