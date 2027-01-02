/**
 * What a person has changed of a connection and not saved yet: its settings, its secret, what is wrong with them, and the button that saves them. The form
 * for a service over HTTP, the one for an agent of another platform (`../../other-agents`) and the one for a database (`../../databases`) work with it.
 * What nobody has saved yet stays while the person looks at another page, except a secret.
 */
import { saysHalfDate } from '@nexgile/ui/half-dates'
import { serverNow } from '@nexgile/ui/server-clock'
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import type { Answer, CallInput } from '../../api/client.ts'
import { useTyped } from '../../connections/typed.ts'
import type { TextKey, Texts } from '../../i18n/index.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { SHARED_CHOICE, SHARED_SECRET } from '../../secrets/shared.ts'
import { Refused } from '../../settings/pages/Refused.tsx'
import { waitsId } from '../../settings/pages/SettingButtons.tsx'
import type { Proposal, Setting } from '../../settings/words.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { useConsole, useTexts } from '../../state/console.tsx'
import { AreaClock } from '../../ui/AreaClock.tsx'
import { Button, type Look } from '../../ui/Button.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Field } from '../../ui/PageField.tsx'
import { type Failure, ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { endOfDay, momentIn } from '../../ui/time.ts'
import { useFocusAfterDrawing } from '../../ui/use-focus.ts'
import { useHeard } from '../../ui/Voice.tsx'
import { useSaw } from '../../ui/use-saw.ts'
import { CERTIFICATE, type Draft, draftOf, emptyDraft, type Form, inOrder, isOtherClient, isShown, leadsElsewhere, NAME, partsIn, placeOf, type Problem, problemsOf, type SecretPart, settingsOf, SHOWS_CERTIFICATE } from '../form.ts'
import { type FormWords, labelIn, NO_WORDS, OF_SERVICE, type Words } from '../words.ts'
import { type FieldsProps, WHOLE_ROW } from './Fields.tsx'
import { Kept, NewSecretTimes, SecretFields } from './Secret.tsx'

export type Held = Answer<'connections.get'>
type Saved = Answer<'connections.save'>
type ToSave = Omit<CallInput<'connections.save'>['body'], 'kind'>

export interface EditProps {
  area: AreaOfMe
  me: { id: string }
  form: Form
  /** Null: it is a new one. */
  held: Held | null
  /** Of a new one: none. */
  name: string | null
  /** The setting that it is, once it was saved. */
  settings: readonly Setting[]
  /** Of a new one: the names that the area has already. */
  taken?: readonly string[]
  proposals: readonly Proposal[]
  at: number | null
  refresh(): void
  onSaved(name: string, saved: Saved): void
  /** Whether somebody has changed what is saved. What stands beside the form speaks of what is saved. */
  onChanged?(isChanged: boolean): void
  /** Of a new one: what the page fills in at first, such as the settings of a connection of another area. */
  start?: { name: string; draft: Draft }
  timeZone?: string | undefined
}
/** What would be saved now, as the Runtime takes it. */
export type ToTry = Pick<ToSave, 'settings' | 'secret' | 'named' | 'test' | 'replaces'> & { name: string }
interface EditOptions {
  /** For a kind with several forms, which of them it is, too. */
  kind: string
  /** Another kind has another route, and other rules. */
  save(params: { area: string; connection: string }, body: ToSave): Promise<Saved>
  /** On the button for a new one. */
  create: TextKey
  /** The name of a new one, until somebody types another. */
  proposed?: string
  /** What else is missing before it can be saved, by its place on the page. */
  lacks?(draft: Draft): ReadonlyMap<string, ReactNode>
  /** Why a second administrator has to agree, beside another address or another way to sign in. Null: for nothing else. */
  looser?(before: Draft, now: Draft): TextKey | null
  words?: FormWords
  /** Why it cannot be saved as it is now: the id of the text that says so. Null: it can. */
  heldBack?(now: ToTry): string | null
  /** Each part is a secret of its own, such as those of the functions of a program: somebody can give some of them now, and the others later. */
  isEachByItself?: boolean
  /** Which of them nobody can give later. */
  isNeeded?: (part: string) => boolean
  /** It has no name of its own that a person would know, so this is asked instead, such as whether an index is to be used. */
  asks?: (draft: Draft) => { create: string; save: string }
  /** The button that saves is not the first thing to do, because a test comes before it. */
  look?: Look
  /** Its secret cannot be one of the area: what makes the connection beside this form does not know them. */
  hasOnlyOwn?: boolean
  /** It is tested before it is saved, so another place needs its secret at once too, although it is only used for the test then. */
  isTested?: boolean
  /** What stands below the name of a new one, where no release names it. */
  nameHint?: TextKey
}

interface Edit {
  /** Null: nobody has typed one. */
  name: string | null
  draft: Draft
  /** The number of the change on which it was made. Null: there was none. */
  base: number | null
}
const kept = new Map<string, Edit>()
const NO_NAMES: readonly string[] = []
const NOTHING: ReadonlyMap<string, ReactNode> = new Map()
const OF_CERTIFICATE = /^certificate/

export function useEdit({ area, me, form, held, name: ofPage, settings, taken = NO_NAMES, proposals, at, refresh, onSaved, onChanged, start, timeZone = held?.timeZone }: EditProps, { kind, save, create, proposed = start?.name ?? '', lacks, looser, heldBack, isEachByItself = false, isNeeded = () => false, words = OF_SERVICE, asks, look = 'main', isTested = false, hasOnlyOwn = false, nameHint = 'connect.name.hint' }: EditOptions) {
  const texts = useTexts()
  const { t, language } = texts
  const { client } = useConsole()
  const box = useRef<HTMLDivElement>(null)
  const focusOn = useFocusAfterDrawing()
  const place = `${kind} ${area.id}/${ofPage ?? ''}`
  const [edit, setKept] = useState<Edit | null>(() => kept.get(place) ?? null)
  const { given, isReplacing, endsOn, goesOn, shared, type, typePart, forget } = useTyped(place)
  const [wrong, setWrong] = useState(NOTHING)

  const saved = useMemo(() => (held ? draftOf(form, held.settings, held.test) : (start?.draft ?? emptyDraft(form))), [form, held, start])
  const draft = edit?.draft ?? saved
  const name = ofPage ?? edit?.name ?? proposed
  const number = held?.change ?? null
  const now = settingsOf(form, draft)
  const isOther = held === null || inOrder(settingsOf(form, saved)) !== inOrder(now) || saved.test !== draft.test
  /** The secrets of the area that it uses now. Of a connection with one secret, that one has no name. */
  const namedNow = held?.named ?? {}
  const namedOne = isEachByItself ? null : (namedNow[''] ?? null)
  const isElsewhere = held !== null && leadsElsewhere(settingsOf(form, saved), now, form.kind)
  const hasOtherClient = held !== null && isOtherClient(settingsOf(form, saved), now, form.kind)
  const allowsMore = held === null ? null : (looser?.(saved, draft) ?? null)
  const all = partsIn(form, draft)
  // of secrets that stand for themselves, only those are asked that nobody has given yet
  const isThere = (name: string): boolean => held !== null && held.parts.some((part) => part.name === name) && !held.missing.includes(name)
  const parts = isEachByItself ? all.filter(({ name }) => isReplacing || !isThere(name)).map((part) => ({ ...part, isRequired: isNeeded(part.name) && !isThere(part.name) })) : all
  // where it leads elsewhere, a second person agrees first, and only then somebody gives the secret for the new place
  const asksSecret = parts.length > 0 && (namedOne !== null ? isReplacing : isElsewhere ? isTested : held === null || isEachByItself || held.secret === 'missing' || isReplacing || hasOtherClient)
  const canShare = asksSecret && !isEachByItself && !hasOnlyOwn
  const chosen = canShare ? shared : null
  const hasSecret = asksSecret && chosen === null && parts.some((part) => (given[part.name] ?? '').trim() !== '')
  /** What it signs in with is one of the area, or is not any more: that is a change of the connection, and not only a new value. */
  const isOtherOwner = chosen !== null || Object.keys(given).some((part) => namedNow[isEachByItself ? part : ''] !== undefined && given[part]!.trim() !== '') || (namedOne !== null && isReplacing)
  const isOnlySecret = held !== null && !isOther && !isOtherOwner
  const isChanged = held === null ? edit !== null || hasSecret || chosen !== null : isOther || isReplacing || hasSecret
  /** Only where the area has its connections on pages does the Runtime watch over the time of a secret. */
  const knowsTimes = area.features?.includes('connections') ?? false
  /** The one of before goes on for a while beside a new one, where the system takes two of them. */
  const mayGoOn = knowsTimes && isReplacing && isOnlySecret && held?.mayGoOn === true
  /** So many days, where somebody has chosen that. */
  const goesOnFor = mayGoOn ? Number(goesOn) : 0

  const setEdit = (next: Edit | null): void => {
    if (next) kept.set(place, next)
    else kept.delete(place)
    setKept(next)
  }
  const heal = (at: string): void => setWrong((before) => (before.size === 0 ? before : new Map([...before].filter(([one]) => one !== at && !one.startsWith(`${at}.`)))))
  const setDraft = (next: Draft): void => {
    const isSame = held !== null && inOrder(settingsOf(form, saved)) === inOrder(settingsOf(form, next)) && saved.test === next.test && next.way === saved.way
    setEdit(isSame ? null : { name: edit?.name ?? null, draft: next, base: edit?.base ?? number })
  }
  const change: FieldsProps['change'] = (at, next) => {
    heal(at)
    setDraft({ ...draft, ...next })
  }
  const undo = (): void => {
    setEdit(null)
    forget()
    setWrong(NOTHING)
  }

  useEffect(() => {
    if (!isChanged) return
    // the browser asks before it throws away what nobody has saved
    const stay = (event: BeforeUnloadEvent): void => event.preventDefault()
    window.addEventListener('beforeunload', stay)
    return () => window.removeEventListener('beforeunload', stay)
  }, [isChanged])
  const isUnsaved = held !== null && isChanged
  useEffect(() => {
    onChanged?.(isUnsaved)
    return () => onChanged?.(false)
  }, [isUnsaved])
  useHeard(() => (isUnsaved ? t('connect.unsaved') : ''))

  const show = (problems: ReadonlyMap<string, ReactNode>): void => {
    setWrong(problems)
    if (problems.size > 0) focusOn(() => box.current?.querySelector<HTMLElement>('[aria-invalid="true"]:is(input, select, textarea), [aria-invalid="true"] input'))
  }
  /** What the page can say about the fields and the secret by itself. */
  const missing = (): Map<string, ReactNode> => {
    const problems = new Map<string, ReactNode>()
    for (const [at, problem] of problemsOf(form, draft)) problems.set(at, problemWords(t, problem))
    if (asksSecret && chosen === null) for (const part of parts) if (part.isRequired && (given[part.name] ?? '').trim() === '') problems.set(`secret.${part.name}`, t('connect.problem.missing'))
    if (hasSecret && endsOn !== '' && (endOfDay(endsOn, timeZone) ?? 0) <= serverNow()) problems.set('endsAt', t('connect.problem.isOver'))
    return problems
  }
  const isReady = (): boolean => {
    const problems = new Map(lacks?.(draft))
    if (ofPage === null) {
      if (!NAME.test(name)) problems.set('name', t(name === '' ? 'connect.problem.missing' : 'connect.problem.name'))
      else if (taken.includes(name)) problems.set('name', t('connect.problem.taken'))
    }
    for (const [at, problem] of missing()) problems.set(at, problem)
    show(problems)
    // half a day on which the secret ends is not "it never ends"
    return !saysHalfDate(box.current) && problems.size === 0
  }

  /** What the Runtime said about a field stands at that field too, for when the dialog is closed. */
  const sayAt = (error: Failure['error']): void => {
    const found = new Map<string, ReactNode>()
    for (const { field, message } of error?.fields ?? []) {
      const at = field.startsWith('parts.') ? `secret.${field.slice('parts.'.length)}` : field === 'value' ? 'secret' : field === 'endsAt' || field === 'secretEndsAt' ? 'endsAt' : field === 'address' ? 'url' : field === 'named' ? 'named' : placeOf(form, draft.way, field)
      if (at !== null) found.set(at, ofRuntime(message))
    }
    show(found)
  }

  const isBehind = edit !== null && number !== edit.base
  const setting = settings.find((one) => one.name === `connections.${name}`)
  const other = isBehind && setting?.change && (
    <Notice title={t('connect.behind', { who: visible(setting.change.by.name ?? setting.change.by.id), at: momentIn(language, Date.parse(setting.change.at), held?.timeZone) })}>
      <p className="wrap-anywhere">{t('changes.reason.is', { reason: visible(setting.change.reason) })}</p>
      <p>{t('connect.behind.next')}</p>
      <AreaClock timeZone={held?.timeZone} of="here" />
    </Notice>
  )
  const done = useRef<Saved | null>(null)
  const sent = useRef<number | null>(null)
  /** Behind the dialog nobody reads that somebody was faster: then the Runtime refuses, the dialog says it, and the next press saves over it. */
  const saw = useSaw(number)
  const own = Object.fromEntries(parts.map((part) => [part.name, given[part.name] ?? '']).filter(([, value]) => value!.trim() !== '')) as Record<string, string>
  const toSave = { settings: now, secret: hasSecret ? own : null, ...(chosen !== null && { named: { '': chosen } }), test: draft.test, replaces: number }
  const toTry: ToTry = { ...toSave, name }
  const end = endsOn === '' ? null : endOfDay(endsOn, timeZone)
  const endsAt = end === null ? null : new Date(end).toISOString()
  const send = async (reason: string): Promise<void> => {
    done.current = null
    sent.current = saw.saw
    const params = { area: area.id, connection: name }
    try {
      if (isOnlySecret) {
        const oldUntil = goesOnFor > 0 ? new Date(serverNow() + goesOnFor * 86_400_000).toISOString() : null
        await client('connections.put_secret', { params, body: { parts: own, ...(knowsTimes && { endsAt, oldUntil }) } })
        done.current = { state: 'changed', number: null, proposal: null, secret: 'kept' }
      } else done.current = await saw.send((replaces) => save(params, { ...toSave, replaces, ...(knowsTimes && hasSecret && { secretEndsAt: endsAt }), reason }))
    } catch (error) {
      if (error instanceof Error && 'fields' in error) sayAt(error as NonNullable<Failure['error']>)
      throw error
    }
  }
  const hasArrived = ({ reason }: Failure): boolean => {
    // nobody knows whether a secret alone arrived. Sending it once more does no harm
    if (isOnlySecret) return false
    const isMine = (one: { by: { id: string }; reason: string } | null | undefined): boolean => one?.by.id === me.id && one.reason === reason
    const isThere = (setting?.change?.number ?? 0) > (sent.current ?? 0) && isMine(setting?.change)
    const waits = proposals.find((one) => one.name === `connections.${name}` && isMine(one))
    if (isThere || waits) done.current ??= { state: waits ? 'waits' : 'changed', number: null, proposal: waits?.id ?? null, secret: parts.length === 0 ? 'none' : hasSecret ? 'kept' : 'missing' }
    return isThere || waits !== undefined
  }
  const waits = proposals.some((one) => one.name === `connections.${name}`)
  /** The certificate is no way of its own, so its parts stand where somebody has chosen it. */
  const besides = draft.way !== CERTIFICATE && isShown(draft, SHOWS_CERTIFICATE)
  const secretFields = (some: readonly SecretPart[]) => (
    <SecretFields
      isEachByItself={isEachByItself}
      parts={some}
      words={words}
      given={given}
      wrong={wrong}
      change={(part, value) => {
        heal(`secret.${part}`)
        heal('secret')
        typePart(part, value)
      }}
    />
  )
  const times = knowsTimes && asksSecret && chosen === null && (
    <NewSecretTimes
      endsOn={endsOn}
      setEndsOn={(day) => {
        heal('endsAt')
        type({ endsOn: day })
      }}
      error={wrong.get('endsAt') ?? null}
      goesOn={mayGoOn ? goesOn : null}
      setGoesOn={(days) => type({ goesOn: days })}
      timeZone={timeZone}
    />
  )
  const replace = (): void => {
    type({ isReplacing: true })
    focusOn(() => box.current?.querySelector<HTMLElement>('[data-field^="secret."] :is(input, textarea)'))
  }
  const keptOnes = held !== null && all.length > 0 && !isElsewhere && !hasOtherClient && (
    <>
      {namedOne === null && <Kept parts={isEachByItself ? all.filter(({ name: part }) => isThere(part)) : all} words={words} replace={replace} />}
      {(isEachByItself ? all.map((part) => ({ part: part.name, title: labelIn(t, words.part(part), part.name) })) : [{ part: null, title: visible(name) }]).map(({ part, title }) => (
        <div key={part} className={WHOLE_ROW}>
          {part !== null && <p className="mb-1 text-label font-medium wrap-anywhere">{title}</p>}
          <OpenPage
            page={SHARED_SECRET}
            area={area}
            place={part === null ? `connections.${name}` : `connections.${name}#${part}`}
            title={title}
            named={namedNow[part ?? ''] ?? null}
            hasOwn={part === null ? held.secret === 'kept' && held.missing.length === 0 : isThere(part)}
            mayChange={held.from === 'page'}
            at={at}
            refresh={refresh}
            own={replace}
          />
        </div>
      ))}
    </>
  )
  return {
    /** Around everything that can be wrong. */
    box,
    draft, saved, wrong, change, setDraft, heal, show, missing, sayAt, isElsewhere, isChanged, asksSecret, isReady, toTry,
    chooseWay(way: string): void {
      setWrong(NOTHING)
      setDraft({ ...draft, way })
    },
    /** What somebody has typed as the secret, by its parts. */
    own,
    /** Of a new one. */
    nameField: ofPage === null && (
      <Field field="name" label={t('connect.name')} hint={t(nameHint)} error={wrong.get('name') ?? null}>
        {(shared) => (
          <input
            {...shared}
            value={name}
            maxLength={63}
            spellCheck={false}
            autoComplete="off"
            autoCapitalize="none"
            onChange={(event) => {
              heal('name')
              setEdit({ name: event.target.value, draft, base: null })
            }}
          />
        )}
      </Field>
    ),
    /** Beside the fields of the way to sign in. */
    secret: asksSecret ? (
      <>
        {canShare && (
          <OpenPage
            page={SHARED_CHOICE}
            area={area}
            chosen={chosen}
            error={wrong.get('named') ?? null}
            choose={(one) => {
              heal('named')
              type({ shared: one })
            }}
          />
        )}
        {chosen === null && secretFields(besides ? parts.filter(({ name: part }) => !OF_CERTIFICATE.test(part)) : parts)}
        {isEachByItself && !isReplacing && held !== null && all.some(({ name: part }) => isThere(part)) && keptOnes}
        {times}
      </>
    ) : (
      keptOnes
),
    certificate: asksSecret && chosen === null && besides && secretFields(parts.filter(({ name: part }) => OF_CERTIFICATE.test(part))),
    /** Below them. `children`: what else is to be said about a secret that stays. */
    aboutSecret: (children?: ReactNode) => (
      <>
        {isElsewhere && <Notice>{t(parts.length === 0 || namedOne !== null ? 'connect.elsewhere' : isTested ? 'connect.elsewhere.tested' : 'connect.elsewhere.secret')}</Notice>}
        {asksSecret && hasOtherClient && held?.secret === 'kept' && <Notice>{t('connect.otherClient')}</Notice>}
        {asksSecret && held?.secret === 'missing' && <Notice kind="bad">{t('connect.secret.missing')}</Notice>}
        {asksSecret && isReplacing && !hasOtherClient && (
          <Button
            onClick={forget}
          >
            {t('connect.secret.keep')}
          </Button>
        )}
        {!isElsewhere && !isReplacing && !hasOtherClient && children}
      </>
    ),
    save: (held === null || isChanged) && (
      <div className={held === null ? '' : 'space-y-3 rounded-lg border border-info/40 bg-info-tint p-3'}>
        {held !== null && <p className="text-label font-medium">{t('connect.unsaved')}</p>}
        {other}
        <div className="flex flex-wrap gap-3">
          <ReasonDialog
            label={t(isOnlySecret ? 'connect.secret.save' : held === null ? create : 'connect.save')}
            look={look}
            confirmLook="main"
            offBecause={waits && !isOnlySecret ? waitsId(`connections.${name}`) : (heldBack?.(toTry) ?? null)}
            title={asks && !isOnlySecret ? asks(draft)[held === null ? 'create' : 'save'] : t(isOnlySecret ? 'connect.secret.save.title' : held === null ? 'connect.create.title' : 'connect.save.title', { name: visible(name) })}
            confirm={t(isOnlySecret ? 'connect.secret.save.now' : 'connect.save.now')}
            reasonLabel={isOnlySecret ? null : t('changes.reason')}
            mayOpen={isReady}
            onOpen={() => {
              saw.open()
              done.current = null
            }}
            send={send}
            failed={(failure) => (
              <div className="space-y-3">
                <WhyNot form={form} words={words} way={draft.way} failure={failure} isOnlySecret={isOnlySecret} />
                {other}
              </div>
            )}
            refresh={refresh}
            at={at}
            hasArrived={hasArrived}
            said={() => t(done.current?.state === 'waits' ? 'changes.said.waits' : isOnlySecret ? 'connect.said.secret' : 'connect.said.saved')}
            onDone={() => {
              const answer = done.current!
              undo()
              onSaved(name, answer)
            }}
            stays={held !== null}
            goesAway={held !== null || asks !== undefined}
          >
            <ul className="list-disc space-y-1 ps-5 text-label">
              <li>{goesOnFor > 0 ? t('connect.save.secret.goesOn', { count: goesOnFor }) : t(isOnlySecret ? 'connect.save.secret' : 'connect.save.when')}</li>
              {isElsewhere && <li>{t('connect.save.second')}</li>}
              {!isElsewhere && allowsMore !== null && <li>{t(allowsMore)}</li>}
              {isElsewhere && parts.length > 0 && namedOne === null && <li>{t('connect.save.secret.again')}</li>}
            </ul>
          </ReasonDialog>
          {isChanged && <Button onClick={undo}>{t(isBehind ? 'connect.takeNew' : 'connect.undo')}</Button>}
        </div>
      </div>
    ),
  }
}

/** The Runtime names what is wrong, "is missing", or says a whole sentence. */
const asSentence = (message: string): string => (/^[a-z]/.test(message) ? `This ${message}${/[.!?]$/.test(message) ? '' : '.'}` : message)

/** What the Runtime says is wrong with a field. It speaks English. */
export const ofRuntime = (message: string): ReactNode => <span lang="en">{visible(asSentence(message))}</span>

function problemWords(t: Texts['t'], problem: Problem): string {
  return problem.kind === 'outside' ? t('connect.problem.outside', { least: problem.least, most: problem.most }) : t(`connect.problem.${problem.kind}`)
}

/** `reason` of the answer. */
const REASONS = { behind: 'changes.refused.behind', waits_already: 'changes.refused.waits', locked: 'changes.refused.locked', only_in_file: 'changes.refused.locked', not_usable: 'connect.refused.notUsable', wrong_secret: 'connect.refused.secret', too_large: 'changes.refused.tooLarge', unchanged: 'changes.refused.unchanged', test_failed: 'connect.refused.test', too_many_rights: 'connect.refused.test' } as const

export function WhyNot({ form, words: ofForm, way, failure: { error, isHeard }, isOnlySecret }: { form: Form; words: FormWords; way: string; failure: Pick<Failure, 'error' | 'isHeard'>; isOnlySecret: boolean }) {
  const { t } = useTexts()
  if (error === null) return <Notice kind="bad">{t(isOnlySecret && isHeard ? 'connect.secret.unsure' : isHeard ? 'shell.notDone' : 'changes.unsure')}</Notice>
  const words = REASONS[(error.reason ?? '') as keyof typeof REASONS]
  if (!words && error.fields.length === 0) return <Refused failure={{ error, isHeard }} />
  return (
    <Notice kind="bad" title={t(words ?? 'connect.refused.notUsable')}>
      {error.fields.length > 0 && (
        <ul className="mt-1 list-disc space-y-1 ps-5">
          {error.fields.map(({ field, message }, index) => (
            <li key={index} className="wrap-anywhere">
              {field !== '' && `${labelIn(t, wordsFor(form, ofForm, way, field), field)}: `}
              {/* the Runtime says what is wrong with a value, and it speaks English */}
              <span lang="en">{visible(message)}</span>
            </li>
          ))}
        </ul>
      )}
    </Notice>
  )
}

/** What stands over a field on this page. */
function wordsFor(form: Form, words: FormWords, way: string, field: string): Words {
  if (field === 'named') return { ...NO_WORDS, label: 'connect.secret' }
  if (field.startsWith('secret.') || field.startsWith('parts.')) {
    const name = field.slice(field.indexOf('.') + 1)
    return words.part({ name, isLong: name === 'key' && way !== 'signed_body' && way !== 'header' })
  }
  const at = placeOf(form, way, field)
  return at === null ? NO_WORDS : at === 'way' ? { ...NO_WORDS, label: 'connect.signIn' } : words.field(at)
}
