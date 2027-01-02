/** An operator notes that somebody has asked something about their data: who, what, by which laws and since when. The page says at once by when they need an answer. */
import { type FormEvent, useEffect, useRef, useState } from 'react'
import { newUuid } from '../../api/names-of-requests.ts'
import { useSend } from '../../inbox/use-send.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { useAnswer, useConsole, usePlace, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { ErrorNotice } from '../../ui/ErrorNotice.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { KnownPart, Page } from '../../ui/Page.tsx'
import { Choices, Field } from '../../ui/PageField.tsx'
import { dayIn } from '../../ui/time.ts'
import { useFocusAfterDrawing } from '../../ui/use-focus.ts'
import { pathToRequest, pathToRequests } from '../asked.ts'
import { askIn, pathToDeath } from '../ask-paths.ts'
import { type Ask, askName } from '../may-have-asked.ts'
import { CAME_BY, type Kind, KINDS, type Law, LAWS, lawName, linesOf, type ListedRequest } from '../words.ts'
import { DuesList } from './Dues.tsx'
import { Over, Words } from './MayHaveAsked.tsx'
import { mayNote } from './RequestList.tsx'

/** `texts` null: nobody has written there yet, and the name and the address are looked for. */
interface Draft { name: string; contact: string; texts: string | null; what: Kind | null; laws: readonly Law[] | null; came: string | null; by: ListedRequest['by'] }
const EMPTY: Draft = { name: '', contact: '', texts: null, what: null, laws: null, came: null, by: 'email' }
/** For these nothing is looked for, so nobody has to say by which words. */
const WITHOUT_A_LOOK: ReadonlySet<Kind> = new Set(['limit', 'no_sale', 'no_automation'])
const MOST_TEXTS = 10
type Wrong = 'name' | 'what' | 'came' | 'texts' | 'contact'
const isDay = (text: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(text)

export function NewRequest({ area }: { area: AreaOfMe }) {
  const { t } = useTexts()
  const { address } = useConsole()
  usePlace()
  const ask = askIn(address.query())
  const known = useAnswer('person_requests.list', { params: { area: area.id }, query: { state: 'open' } })
  return (
    <Page title={t('requests.new')} above={<Link to={pathToRequests(area.id)} className="mb-3 inline-block text-label underline underline-offset-2">{t('requests.toList')}</Link>}>
      {mayNote(area) ? <KnownPart known={known}>{known.data && (ask === null ? <Form area={area} laws={known.data.laws} today={known.data.today} /> : <FromLetter key={ask} area={area} ask={ask} laws={known.data.laws} today={known.data.today} />)}</KnownPart> : <Notice>{t('requests.notYours')}</Notice>}
    </Page>
  )
}

/** What stands in the letter is in the form, and whoever notes it looks whether it is right. */
function FromLetter({ area, ask, ...rest }: { area: AreaOfMe; ask: string; laws: readonly Law[]; today: string }) {
  const { t, language } = useTexts()
  const known = useAnswer('person_asks.get', { params: { area: area.id, ask } })
  // when somebody else notes it meanwhile, or the answer to this person got lost, the request stands here in place of the form
  const letter = known.data
  return (
    <KnownPart known={known} isSecond>
      {letter && (
        <>
          <section aria-label={askName(t, letter)} className="mb-5 max-w-3xl rounded-lg border px-4 py-3">
            <p className="text-label text-secondary">{t('requests.may.letter', { day: dayIn(language, letter.came) })}</p>
            <Words area={area.id} ask={letter} />
          </section>
          {letter.what === null ? <Notice>{letter.asks === 'died' ? <Link to={pathToDeath(area.id, ask)} className="underline underline-offset-2">{t('requests.died.note')}</Link> : <Link to={pathToRequests(area.id)} className="underline underline-offset-2">{t('requests.person.title')}</Link>}</Notice> : letter.state === 'open' ? <Form area={area} ask={letter} {...rest} /> : letter.request === null ? <Notice>{t('requests.may.notOpen')}</Notice> : <Notice><Link to={pathToRequest(area.id, letter.request)} className="underline underline-offset-2">{t('requests.may.noted', { number: String(letter.request) })}</Link></Notice>}
        </>
      )}
    </KnownPart>
  )
}

/** `laws`: those of the newest request, because the next one is mostly of the same. */
function Form({ area, ask = null, laws: before, today }: { area: AreaOfMe; ask?: Ask | null; laws: readonly Law[]; today: string }) {
  const { t, language } = useTexts()
  const { client, address, voice } = useConsole()
  const form = useRef<HTMLFormElement>(null)
  const focusOn = useFocusAfterDrawing()
  const [draft, setDraft] = useState<Draft>(() => (ask === null ? EMPTY : { ...EMPTY, name: ask.name ?? '', contact: ask.contact ?? '', what: ask.what, came: ask.came, by: ask.by }))
  const [first] = useState({ laws: before, today })
  const [wrong, setWrong] = useState<Partial<Record<Wrong, string>>>({})
  const { state, send } = useSend(async () => {})
  // the same form once more is the same request: after an answer that got lost, a second press notes no second one
  const sent = useRef<{ text: string; key: string } | null>(null)
  const { name, contact, what, by } = draft
  const [laws, came, texts] = [draft.laws ?? first.laws, draft.came ?? first.today, draft.texts ?? [name, contact].map((one) => one.trim()).filter(Boolean).join('\n')]
  const isLookedFor = what === null || !WITHOUT_A_LOOK.has(what)
  const change = (more: Partial<Draft>): void => {
    setDraft((all) => ({ ...all, ...more }))
    setWrong((all) => Object.fromEntries(Object.entries(all).filter(([field]) => !(field in more) && !(field === 'texts' && draft.texts === null))))
  }
  const say = (problems: Partial<Record<Wrong, string>>): void => {
    setWrong(problems)
    // in the order of the page
    const field = (['what', 'name', 'contact', 'texts', 'came'] as const).find((one) => problems[one] !== undefined)
    if (field) focusOn(() => form.current?.querySelector<HTMLElement>(`[data-field="${field}"] :is(input, select, textarea)`))
  }
  useEffect(() => {
    if (state.kind !== 'error') return
    const said = state.error.fields.flatMap(({ field }): Array<[Wrong, string]> => {
      const of = field.split('.')[0]!
      return of === 'texts' ? [['texts', t('requests.wrong.texts')]] : of === 'came' ? [['came', t('requests.wrong.came')]] : of === 'name' ? [['name', t('requests.wrong.name')]] : of === 'contact' ? [['contact', t('requests.wrong.contact')]] : []
    })
    say(Object.fromEntries(said))
  }, [state])
  const submit = (event: FormEvent): void => {
    event.preventDefault()
    const lines = isLookedFor ? linesOf(texts) : []
    const problems: Partial<Record<Wrong, string>> = {
      ...(name.trim() === '' && { name: t('requests.wrong.name') }), ...(what === null && { what: t('requests.wrong.what') }), ...((!isDay(came) || came > first.today) && { came: t('requests.wrong.came') }),
      ...(isLookedFor && lines.length === 0 && { texts: t('requests.wrong.texts') }), ...(lines.length > MOST_TEXTS && { texts: t('requests.wrong.many', { most: String(MOST_TEXTS) }) }),
    }
    if (Object.keys(problems).length > 0) return say(problems)
    setWrong({})
    const body = { ...(ask !== null && { ask: ask.id }), what: what!, laws: [...laws], came, by, name: name.trim(), contact: contact.trim() || null, texts: lines }
    const text = JSON.stringify(body)
    if (sent.current?.text !== text) sent.current = { text, key: newUuid() }
    const { key } = sent.current
    void send(() => client('person_requests.add', { params: { area: area.id }, body: { key, ...body } }), ({ number }) => {
      voice.say(t('requests.noted', { number: String(number) }))
      address.go(pathToRequest(area.id, number))
    })
  }
  const radio = 'flex min-h-8 items-center gap-2 text-label pointer-coarse:min-h-11'
  const isFieldNamed = state.kind === 'error' && Object.keys(wrong).length > 0
  return (
    <form ref={form} onSubmit={submit} noValidate aria-label={t('requests.new')} className="max-w-3xl space-y-5 rounded-lg border bg-paper px-4 py-4">
      <Choices field="what" label={t('requests.what.question')} error={wrong.what ?? null}>
        <div className="grid gap-x-6 sm:grid-cols-2">
          {KINDS.map((one) => (
            <label key={one} className={radio}>
              <input type="radio" name="what" className="size-4 shrink-0" checked={what === one} onChange={() => change({ what: one })} />
              <span className="min-w-0 break-words">{t(`requests.what.${one}`)}</span>
            </label>
          ))}
        </div>
      </Choices>
      <Field field="name" label={t('requests.who')} hint={t('requests.who.more')} error={wrong.name ?? null}>
        {(shared) => <input {...shared} dir="auto" maxLength={200} autoComplete="off" aria-required value={name} onChange={(event) => change({ name: event.target.value })} />}
      </Field>
      <Field field="contact" label={`${t('requests.contact')} ${t('inbox.field.optional')}`} hint={t('requests.contact.more')} error={wrong.contact ?? null}>
        {(shared) => <input {...shared} dir="auto" maxLength={300} autoComplete="off" value={contact} onChange={(event) => change({ contact: event.target.value })} />}
      </Field>
      {isLookedFor && (
        <Field field="texts" label={t('requests.texts')} hint={t('requests.texts.more')} error={wrong.texts ?? null}>
          {(shared) => <textarea {...shared} dir="auto" rows={4} maxLength={2_100} spellCheck={false} aria-required value={texts} onChange={(event) => change({ texts: event.target.value })} className={`${shared.className} py-1`} />}
        </Field>
      )}
      <div className="grid gap-5 sm:grid-cols-2">
        <Field field="came" label={t('requests.came.question')} error={wrong.came ?? null}>
          {(shared) => <input {...shared} type="date" max={first.today} aria-required value={came} onChange={(event) => change({ came: event.target.value })} />}
        </Field>
        <Field field="by" label={t('requests.by')} error={null}>
          {(shared) => (
            <select {...shared} value={by} onChange={(event) => change({ by: event.target.value as Draft['by'] })}>
              {CAME_BY.map((one) => <option key={one} value={one}>{t(`requests.by.${one}`)}</option>)}
            </select>
          )}
        </Field>
      </div>
      <Choices field="laws" label={t('requests.laws.question')} hint={t('requests.laws.more')} error={null}>
        <div className="flex flex-wrap gap-x-6">
          {LAWS.map((law) => (
            <label key={law} className={radio}>
              <input type="checkbox" className="size-4 shrink-0" checked={laws.includes(law)} onChange={(event) => change({ laws: event.target.checked ? [...laws, law] : laws.filter((one) => one !== law) })} />
              <span>{lawName(t, law)}</span>
            </label>
          ))}
        </div>
      </Choices>
      {what !== null && isDay(came) && came <= first.today && <Days area={area} what={what} laws={laws} came={came} />}
      <Button type="submit" look="main" disabled={state.kind === 'sends'}>{t('requests.note')}</Button>
      {state.kind === 'unsure' && <div role="alert"><Notice kind="bad" title={t('requests.unsure.other')} /></div>}
      {state.kind === 'error' && !isFieldNamed && (state.error.reason === 'ask_over' ? <Over /> : <ErrorNotice error={state.error} />)}
      <p className="text-label text-secondary">{t('requests.note.more', { today: dayIn(language, first.today) })}</p>
    </form>
  )
}

/** By when the person has to get an answer, before anybody notes it. */
function Days({ area, what, laws, came }: { area: AreaOfMe; what: Kind; laws: readonly Law[]; came: string }) {
  const { t, language } = useTexts()
  const { data } = useAnswer('person_requests.days', { params: { area: area.id }, query: { what, laws: laws.join(','), came } }, { every: 600_000 })
  return (
    // its place is there before its lines are, so that the button below does not move away from whoever presses it
    <section aria-label={t('requests.days')} className="rounded-md border bg-fill-selected px-3 py-3 text-label" style={{ minHeight: `${(Math.max(laws.length, 1) + 4) * 1.4 + 1.5}rem` }} data-days={data?.due}>
      {data && (
        <>
          <p className="font-medium">{t('requests.days.due', { day: dayIn(language, data.due) })}</p>
          <DuesList dues={data.dues} heard={data.heard} send={data.send} due={data.due} />
          {!data.needsProof && <p className="mt-1">{t('requests.days.noProof')}</p>}
        </>
      )}
    </section>
  )
}
