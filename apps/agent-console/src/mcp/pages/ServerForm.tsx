/**
 * One MCP server on the page: which one, how it signs in, what of it agents may use, and the button that saves it. The same for a new connection and for one that is
 * there: that one keeps how it signs in until somebody asks for another way.
 */
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { ApiError } from '../../api/client.ts'
import { isBlocked, useSend } from '../../inbox/use-send.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { SHARED_SECRET } from '../../secrets/shared.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { Refused } from '../../settings/pages/Refused.tsx'
import { areaPath } from '../../state/address.ts'
import { type Shown, useConsole, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { Link } from '../../ui/Link.tsx'
import { NoAnswer } from '../../ui/NoAnswer.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Field } from '../../ui/PageField.tsx'
import { useFocusAfterDrawing } from '../../ui/use-focus.ts'
import { useLook } from '../use-look.ts'
import { type Allow, asked, canLook, type Connection, type Given, given, headersIn, isAboutSignIn, isOAuth, type Kind, missingIn, NAME, nameFor, NOTHING, sameAddress, type Servers, type Service, signInOf, turned, usesSecret, type Way, wrongFields } from '../words.ts'
import { Choose } from './Choose.tsx'
import { ForPackage, type ForWhat } from './ForPackage.tsx'
import { Problem, SignInCard } from './SignInCard.tsx'
import { TextsCard } from './TextsCard.tsx'
import { ToolsCard } from './ToolsCard.tsx'

export interface ServerFormProps {
  area: AreaOfMe
  known: Shown<Servers>
  servers: Servers
  /** Null: a new one. */
  connection: Connection | null
  /** An administrator, and the connection is none of the settings file. */
  mayChange: boolean
  /** What nobody but this person has seen yet, such as a change that waits. */
  onSaved(saved: { name: string; state: 'changed' | 'waits'; number: number | null }): void
}

/** The fields that have their own place on the page, in its order. */
const PLACES = ['address', 'signIn.header', 'signIn.secret', 'signIn.client.id', 'signIn.client.secret', 'passOn', 'name', 'reason'] as const

export function ServerForm({ area: ofMe, known, servers, connection, mayChange, onSaved }: ServerFormProps) {
  const { t } = useTexts()
  const { id: area } = ofMe
  const { client, voice } = useConsole()
  const page = useRef<HTMLDivElement>(null)
  const { look: { isAsking, seen, service, failed }, lookAt, lookAgain } = useLook(area)
  const [address, setAddress] = useState(connection?.address ?? '')
  /** As it is saved, for whoever changes it. A secret never comes back, so it is typed again. */
  const asSaved = (): Given => ({ ...given(connection?.way ?? 'none'), header: connection?.header ?? '', named: connection?.named ?? null })
  /** Null: as it is saved. One that has no secret yet asks for it at once. */
  const [all, setAll] = useState<Given | null>(() => (mayChange && connection?.needsSecret ? asSaved() : null))
  const [chosen, setChosen] = useState<Allow>(connection?.allow ?? NOTHING)
  const [headers, setHeaders] = useState(connection?.passOn.join(', ') ?? '')
  const [isForTests, setForTests] = useState(connection?.test ?? false)
  /** Null: the one that the page proposes. */
  const [ownName, setName] = useState<string | null>(null)
  const [reason, setReason] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [forWhat, setForWhat] = useState<ForWhat | null>(null)
  /** The change that the person has before them. Another one that comes meanwhile does not take its place. */
  const [replaces, setReplaces] = useState(connection?.change ?? null)
  /** What was sent last. By this the page finds it again when the answer gets lost. */
  const sent = useRef({ allow: '', after: 0 })
  const focusOn = useFocusAfterDrawing()
  const { state, send } = useSend(known.refresh)

  const isOther = connection === null || all !== null
  const isHere = seen !== null && sameAddress(seen.address, address)
  const way: Way = all?.way ?? connection?.way ?? 'none'
  const found: Service | null = isHere ? service : null
  const isAnswer = isHere && (!isOther || (all !== null && seen.how === asked(all, found)))
  const looked = isAnswer ? seen.looked : null
  const offer = looked?.offer ?? null
  const needsLook = isOther && all !== null && canLook(all, found) && offer === null
  const taken = servers.connections.map((one) => one.name)
  const name = connection?.name ?? ownName ?? nameFor(address, servers.servers.find((one) => sameAddress(one.address, address)), taken)
  const change = (more: Partial<Given>): void => {
    setAll((before) => ({ ...(before ?? given(way)), ...more }))
    setErrors({})
  }
  const wrong = (next: Record<string, string>): void => {
    setErrors(next)
    const first = PLACES.find((place) => next[place] !== undefined)
    if (first) focusOn(() => page.current?.querySelector<HTMLElement>(`[data-field="${first}"] :is(input, textarea)`))
  }
  const missing = (fields: readonly string[]): Record<string, string> => Object.fromEntries(fields.map((field) => [field, t('mcp.missing')]))

  // a page about a server shows what it offers now. Whoever may only read the list does not ask it
  const isSaved = connection !== null
  useEffect(() => {
    if (isSaved) void lookAgain(connection.name, connection.address)
  }, [isSaved, connection?.name])

  /** `how` null: the Runtime finds out how the server wants it. */
  const ask = async (at: string, how: Given | null): Promise<void> => {
    const lacks = [...(at.trim() === '' ? ['address'] : []), ...(how ? missingIn(how, found) : [])]
    if (lacks.length > 0) return wrong(missing(lacks))
    setErrors({})
    const answer = await lookAt(at.trim(), how, sameAddress(at, seen?.address ?? '') ? service : null)
    if (!answer) return
    if (how === null) setAll({ ...given(answer.way), ...(all && all.way === answer.way && sameAddress(at, seen?.address ?? '') && all) })
    voice.say(answer.offer ? t('mcp.seen', { tools: answer.offer.tools.length, texts: answer.offer.texts.length, prompts: answer.offer.prompts.length }) : answer.problem || answer.noService ? '' : t('mcp.seen.signIn'))
  }
  const choose = (at: string): void => {
    setAddress(at)
    void ask(at, null)
  }
  // what the Runtime says about the address stands beside it
  useEffect(() => {
    if (failed?.error) wrong(wrongFields(failed.error))
  }, [failed])

  const turn = useCallback((kind: Kind, names: readonly string[], isOn: boolean) => setChosen((before) => ({ ...before, [kind]: turned(before[kind], names, isOn) })), [])
  const forPackage = useCallback((kind: Kind, one: string) => setForWhat({ kind, name: one }), [])

  const save = (event: FormEvent): void => {
    event.preventDefault()
    const lacks = missing([...(address.trim() === '' ? ['address'] : []), ...(all ? missingIn(all, found) : []), ...(reason.trim() === '' ? ['reason'] : [])])
    if (connection === null && !NAME.test(name)) lacks.name = t('mcp.name.wrong')
    if (connection === null && taken.includes(name)) lacks.name = t('mcp.name.taken')
    if (Object.keys(lacks).length > 0) return wrong(lacks)
    if (needsLook || (isOther && !isHere)) return wrong({ look: t('mcp.save.lookFirst') })
    setErrors({})
    const there = offer && { tools: offer.tools.map((one) => one.name), texts: offer.texts.map((one) => one.address), prompts: offer.prompts.map((one) => one.name) }
    // of a server that nobody has saved, only what it offers can be chosen
    const allow = connection === null ? { tools: chosen.tools.filter((one) => there?.tools.includes(one)), texts: chosen.texts.filter((one) => there?.texts.includes(one)), prompts: chosen.prompts.filter((one) => there?.prompts.includes(one)) } : chosen
    sent.current = { allow: JSON.stringify(allow), after: replaces ?? 0 }
    void send(
      () => client('mcp_servers.save', { params: { area, connection: name }, body: { address: address.trim(), signIn: all && signInOf(all, found), ...(all && { named: usesSecret(all, found) ? all.named : null }), passOn: headersIn(headers), allow, test: isForTests, replaces, reason: reason.trim() } }, { timeoutMs: 65_000 }),
      async (answer) => {
        if (answer.state === 'changed') {
          setReplaces(answer.number)
          setAll(null)
          setReason('')
        }
        await known.refresh()
        voice.say(t(answer.state === 'waits' ? 'changes.said.waits' : 'mcp.saved'))
        onSaved({ name, state: answer.state, number: answer.number })
        // with another sign-in, the server may offer something else
        if (answer.state === 'changed' && connection !== null && all !== null) void lookAgain(name, address.trim())
      },
    )
  }
  // no answer came, and what the page knows now says that it was saved after all
  const arrived = state.kind === 'unsure' ? servers.connections.find((one) => one.name === name && sameAddress(one.address, address) && (one.change ?? 0) > sent.current.after && JSON.stringify(one.allow) === sent.current.allow) : undefined
  const isThere = arrived !== undefined
  useEffect(() => {
    if (!arrived) return
    setReplaces(arrived.change)
    setAll(null)
    setReason('')
    voice.say(t('mcp.saved'))
    onSaved({ name, state: 'changed', number: arrived.change })
  }, [isThere])
  useEffect(() => {
    if (state.kind !== 'error') return
    const fields = wrongFields(state.error)
    const headerWrong = Object.entries(fields).find(([field]) => field.startsWith('passOn'))?.[1]
    wrong({ ...fields, ...(headerWrong !== undefined && { passOn: headerWrong }), ...(fields.connection !== undefined && { name: fields.connection }) })
  }, [state])

  const problem = looked?.problem ?? null
  const isAway = problem !== null && !isAboutSignIn(problem.code)
  const showsRest = connection !== null || (isHere && all !== null && !isAway)
  const isBehind = state.kind === 'error' && state.error.reason === 'behind'
  const placed = state.kind === 'error' && wrongFields(state.error)
  const isPlaced = placed && Object.keys(placed).length > 0 && Object.keys(placed).every((field) => (PLACES as readonly string[]).includes(field) || field.startsWith('passOn') || field === 'connection')
  const errorOf = (field: string): string | null => errors[field] ?? null
  const mayTurn = mayChange && (connection !== null || offer !== null)
  const open = mayTurn ? chosen : connection === null ? NOTHING : connection.allow

  return (
    <div ref={page} className="grid max-w-6xl items-start gap-6 lg:grid-cols-[minmax(0,11fr)_minmax(0,9fr)]">
      <div className="grid min-w-0 gap-6">
        {isOther && (
          <Choose servers={servers} address={address} onWrite={setAddress} onLook={connection === null ? choose : (at) => void (setAddress(at), ask(at, null))} isAsking={isAsking} error={errorOf('address')} />
        )}
        {isAsking && <Asking />}
        {!isAsking && failed && !errors.address && <div role="alert">{failed.error ? <ErrorWords error={failed.error} /> : <Notice kind="bad">{t('mcp.look.lost')}</Notice>}</div>}
        {!isAsking && isOther && isAway && <Problem area={area} way={way} saved={null} problem={problem} />}
        {showsRest && (
          <SignInCard
            area={ofMe} servers={servers} all={all} way={way} header={all ? null : connection?.header ?? null} service={found} looked={isOther && isAway ? null : looked ?? (isHere && seen.looked.noService !== null ? seen.looked : null)} saved={isOther ? null : connection.name}
            isAsking={isAsking} needsLook={needsLook} errors={errors} onGive={change} onLook={() => void ask(address, all)}
            actions={connection !== null && mayChange && (all === null ? <Button onClick={() => setAll(asSaved())}>{t('mcp.signIn.other')}</Button> : <Button onClick={() => { setAll(null); setAddress(connection.address); setErrors({}); void lookAgain(connection.name, connection.address) }}>{t('mcp.signIn.asBefore')}</Button>)}
          >
            {connection !== null && all === null && (connection.named !== null || connection.hasOwn || connection.needsSecret) && (
              <div className="mb-4 empty:hidden">
                <OpenPage
                  page={SHARED_SECRET}
                  area={ofMe}
                  place={`connections.${connection.name}`}
                  title={connection.name}
                  named={connection.named}
                  hasOwn={connection.hasOwn}
                  mayChange={mayChange}
                  at={known.at}
                  refresh={() => void known.refresh()}
                  own={() => {
                    setAll({ ...asSaved(), named: null })
                    focusOn(() => page.current?.querySelector<HTMLElement>('[data-field^="signIn."] input[type="password"]'))
                  }}
                />
              </div>
            )}
            {mayChange ? (
              <Field field="passOn" label={t('mcp.headers')} hint={t('mcp.headers.more')} error={errorOf('passOn')}>
                {(shared) => <input {...shared} type="text" autoCapitalize="none" autoComplete="off" spellCheck={false} dir="ltr" maxLength={2000} value={headers} onChange={(event) => setHeaders(event.target.value)} />}
              </Field>
            ) : (
              connection !== null && connection.passOn.length > 0 && (
                <p className="text-label wrap-anywhere">
                  {t('mcp.headers')}: {connection.passOn.map(visible).join(', ')}
                </p>
              )
            )}
          </SignInCard>
        )}
        <TextsCard offer={offer} chosen={open} onTurn={mayTurn ? turn : undefined} onPackage={connection !== null && !isOther ? forPackage : undefined} />
      </div>
      <ToolsCard offer={offer} chosen={open} onTurn={mayTurn ? turn : undefined} onPackage={connection !== null && !isOther ? forPackage : undefined}>
        {offer === null && <p className="mb-2 text-label">{t(isAsking ? 'mcp.asks' : isOther && all !== null && isHere && !needsLook && problem === null ? 'mcp.tools.afterSave' : 'mcp.tools.before')}</p>}
      </ToolsCard>
      {mayChange && showsRest && (
        <form onSubmit={save} noValidate aria-labelledby="mcp-save" className="min-w-0 space-y-4 rounded-lg border bg-paper p-4 lg:col-span-2">
          <h2 id="mcp-save" className="text-label-lg font-semibold">
            {t(connection === null ? 'mcp.save.new' : 'mcp.save.change')}
          </h2>
          <div className="grid gap-4 lg:grid-cols-2">
            {connection === null && (
              <Field field="name" label={t('mcp.name')} hint={t('mcp.name.more')} error={errorOf('name')}>
                {(shared) => <input {...shared} type="text" autoCapitalize="none" autoComplete="off" spellCheck={false} maxLength={63} value={name} onChange={(event) => setName(event.target.value)} />}
              </Field>
            )}
            <Field field="reason" label={t('changes.reason')} error={errorOf('reason')}>
              {(shared) => <textarea {...shared} rows={2} maxLength={2000} value={reason} onChange={(event) => setReason(event.target.value)} />}
            </Field>
          </div>
          <label className="flex min-h-8 items-start gap-2 text-label pointer-coarse:min-h-11">
            <input type="checkbox" className="mt-0.5 size-4 shrink-0" checked={isForTests} onChange={(event) => setForTests(event.target.checked)} />
            <span className="min-w-0">
              {t('mcp.test')}
              <span className="block text-secondary">{t(connection === null ? 'mcp.test.more.new' : 'mcp.test.more')}</span>
            </span>
          </label>
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" look="main" disabled={isBlocked(state, known.at)}>
              {t(connection === null ? 'mcp.save' : 'mcp.save.now')}
            </Button>
            {state.kind === 'sends' && <span className="text-label text-secondary">{t('reason.sends')}</span>}
          </div>
          <div role="alert" className="empty:hidden">
            {errors.look && <Notice kind="bad">{errors.look}</Notice>}
            {state.kind === 'unsure' && !isThere && <NoAnswer text="changes.unsure" at={known.at} lost={state} />}
            {state.kind === 'error' && !isPlaced && !errors.look && <NotSaved error={state.error} />}
          </div>
          {isBehind && connection !== null && (
            <p className="text-label">
              <Link to={`${areaPath(area, 'changes')}?name=${encodeURIComponent(`connections.${name}`)}`} className="underline underline-offset-2">
                {t('mcp.changes')}
              </Link>
            </p>
          )}
        </form>
      )}
      {forWhat && connection && <ForPackage area={area} connection={connection.name} what={forWhat} prompt={offer?.prompts.find((one) => forWhat.kind === 'prompts' && one.name === forWhat.name) ?? null} close={() => setForWhat(null)} />}
    </div>
  )
}

function Asking() {
  const { t } = useTexts()
  return (
    <p className="flex min-h-12 items-center gap-2 rounded-lg border border-subtle bg-paper px-4 py-3 text-label-sm text-secondary animate-[appear_1ms_400ms_both]">
      <span aria-hidden="true" className="size-4 shrink-0 rounded-full border-2 border-accent border-t-transparent motion-safe:animate-spin" />
      {t('mcp.asks')}
    </p>
  )
}

const REASONS = ['other_service', 'no_sign_in'] as const
/** Why it was not saved. */
function NotSaved({ error }: { error: ApiError }) {
  const { t } = useTexts()
  const reason = REASONS.find((one) => one === error.reason)
  if (!reason) return <Refused failure={{ error, isHeard: false }} />
  return (
    <Notice kind="bad" title={t(`mcp.refused.${reason}`)}>
      <p lang="en" className="break-words">
        {visible(error.message)}
      </p>
    </Notice>
  )
}
