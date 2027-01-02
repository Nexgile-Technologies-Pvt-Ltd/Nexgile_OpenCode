/**
 * The page on which somebody without an account talks with one agent (#2177, docs/agents/public-agents.md): open by a link, or in the window that
 * `button.ts` puts on a website. The Runtime has written into the document what stands here before the first word, so nothing is asked and nothing is
 * kept before somebody sends a message.
 *
 * What the agent says is text from outside, also here: it is drawn as text, and a link in it is only its letters.
 */
// First: an older browser gets here what the rest calls
import '@nexgile/ui/older-browsers'
import { lettersOn, type TalkSettings, type WindowMessage } from '@nexgile/agent-spec/public-window'
import { serverNow } from '@nexgile/ui/server-clock'
import { follow } from '../api/follow-stream.ts'
import { type Face, type LiveEvent, type Message, type Proof, Refusal, type Talk, VisitorApi } from './api.ts'
import { icon, type Inside, make, typed } from './draw.ts'
import './page.css'
import { put } from './put.ts'
import { QUIET_MS, VisitorSecret } from './visitor.ts'
import { hasWord, wordsIn } from './words.ts'

const settings = JSON.parse(document.querySelector<HTMLMetaElement>('meta[name="talk"]')!.content) as TalkSettings<Face>
const isWindow = settings.door === 'window'
let { face } = settings
const words = wordsIn(face.language)
/** Several people use this computer, says the website around the window, or whoever made the link. */
const isShared = new URLSearchParams(location.search).has('shared')
const secret = new VisitorSecret(`nexgile-visitor ${settings.api}`, isShared)
const api = new VisitorApi(settings, face.language, secret)

const SEND = icon('M4 12l16-8-6 16-3-7z', 'M11 13l9-9')
const STOP = icon('M7 7h10v10H7z')
/** So long an answer may take before the page says that it still goes on. */
const SLOW_MS = 8_000
/** So long before a talk goes from a shared computer the page asks whether somebody is there. */
const ASKS_MS = 60_000
/** Then nobody sends the same by itself any more. */
const MOST_TRIES = 30

const isByTouch = (): boolean => matchMedia('(pointer: coarse)').matches
/** An answer that is still to come. `waits` and `in_line` too: nobody has to do anything for it. */
const isOpen = (state: Message['state']): boolean => ['in_line', 'works', 'waits', 'held'].includes(state)

/** What draws the words of the agent comes right behind the page, so that the page itself stands there sooner. */
let drawn: typeof import('./answer.ts').drawn | null = null
const undrawn = new Map<HTMLElement, { text: string; isWritten: boolean }>()
function draw(into: HTMLElement, text: string, isWritten = false): void {
  if (drawn) return into.replaceChildren(...drawn(text, isWritten))
  undrawn.set(into, { text, isWritten })
  // signs that go away again a moment later would only be in the way
  if (!/[*_`#|<$&[\\]/.test(text)) into.replaceChildren(...asWritten(text))
}
const asWritten = (text: string): HTMLElement[] => [make('p', { dir: 'auto' }, typed(text.replace(/ ?\[source \d{1,6}\]/g, '')))]
// without it every word is there, with the signs around it
void import('./answer.ts').then((answer) => answer.drawn, () => asWritten).then((draws) => {
  drawn = draws
  keepAtEnd(() => { for (const [into, { text, isWritten }] of undrawn) draw(into, text, isWritten) })
})

// --- What stands on the page ----------------------------------------------------------------------------------------------------------

const heard = make('p', { className: 'heard', role: 'status' })
/** For whoever hears the page. The same words once more are said once more. */
function tell(text: string): void {
  heard.textContent = heard.textContent === text ? `${text}\u00a0` : text
}

const moreButton = make('button', { type: 'button', className: 'sign', ariaLabel: words('more'), title: words('more'), ariaExpanded: 'false' }, icon('M5 12h.01M12 12h.01M19 12h.01'))
const closeButton = make('button', { type: 'button', className: 'sign', ariaLabel: words('close'), title: words('close') }, icon('M6 6l12 12M18 6L6 18'))
const newButton = make('button', { type: 'button' }, words('newTalk'))
const deleteButton = make('button', { type: 'button' }, words('delete'))
const privacy = (): HTMLElement | null => face.privacy === null ? null : make('a', { href: face.privacy, target: '_blank', rel: 'noopener noreferrer' }, words('privacy'), make('span', { className: 'heard' }, ` (${words('privacy.newTab')})`))
const others = face.languages.filter((one) => one !== face.language)
const more = make('div', { className: 'more', hidden: true },
  newButton, deleteButton, make('p', {}, words('delete.byItself', { days: face.keepDays })), privacy(),
  // the window has the language of the website around it
  ...(isWindow ? [] : others.map((one) => make('a', { href: `?language=${one}${isShared ? '&shared' : ''}`, lang: one, hreflang: one }, { en: 'English', de: 'Deutsch' }[one]))),
)
const title = make('h1', { tabIndex: -1, dir: 'auto' }, typed(face.name))
const top = make('header', {}, make('div', {}, title, make('p', {}, words('program'))), moreButton, isWindow && closeButton)

const earlier = make('button', { type: 'button', className: 'plain', hidden: true }, words('earlier'))
const turns = make('ol', { className: 'turns' })
const proofs = make('div', { className: 'proofs' })
const choices = make('div', { className: 'choices' })
const notice = make('div', { className: 'notice', role: 'alert' })
const greeting = make('div', { className: 'answer' })
draw(greeting, face.greeting)
const talkPart = make('main', { tabIndex: -1, ariaLabel: words('talk') },
  face.isForTests === true && make('p', { className: 'notice' }, words('test')),
  greeting,
  make('p', { className: 'data', id: 'data', dir: 'auto' }, typed(face.data), ' ', privacy()),
  earlier, turns, proofs, notice, choices,
)

const field = make('textarea', { rows: 1, placeholder: words('write'), ariaLabel: words('write.label'), dir: 'auto', enterKeyHint: 'send', autocomplete: 'off' })
field.setAttribute('aria-describedby', 'data')
const sendButton = make('button', { type: 'submit', className: 'main', ariaLabel: words('send'), title: words('send') }, SEND)
const stopButton = make('button', { type: 'button', className: 'main', ariaLabel: words('stop'), title: words('stop'), hidden: true }, STOP)
const writing = make('form', { className: 'write' }, field, sendButton, stopButton)
const below = make('footer', {}, writing)

document.body.replaceChildren(top, more, talkPart, below, heard)
if (face.look.color !== null) {
  document.documentElement.style.setProperty('--of', face.look.color)
  document.documentElement.style.setProperty('--on', lettersOn(face.look.color))
}
const look = new URLSearchParams(location.search).get('look')
if (isWindow && look !== null) document.documentElement.classList.add(look === 'dark' ? 'dark' : 'light')
document.documentElement.classList.toggle('window', isWindow)

// --- What was said --------------------------------------------------------------------------------------------------------------------

interface Turn {
  part: HTMLLIElement
  answer: HTMLElement
  state: HTMLElement
  message: Message
  /** With the signs of the sources, as it comes. */
  text: string
  /** As it was drawn last. */
  isWritten?: boolean
}
/** By their numbers. The one that is on its way to the Runtime has the number 0. */
const all = new Map<number, Turn>()
let talk: string | null = null
let unfollow: (() => void) | null = null
/** The events that the messages on the page have in them already. */
let seen = 0
let slow: ReturnType<typeof setTimeout> | undefined
/** Something goes to the Runtime, so nothing else is sent. */
let isSending = false

const newest = (): Turn | undefined => [...all.values()].at(-1)
const isBusy = (): boolean => isSending || isOpen(newest()?.message.state ?? 'answered')
/** Whether somebody reads the last lines: then the page goes along with what comes, and else it stays where it is. */
const isAtEnd = (): boolean => talkPart.scrollHeight - talkPart.scrollTop - talkPart.clientHeight < 80
function keepAtEnd(deed: () => void, always = false): void {
  const goes = always || isAtEnd()
  deed()
  if (goes) talkPart.scrollTop = talkPart.scrollHeight
}

// the keyboard of a telephone takes half of the room: whoever reads the last lines still has them in front of them then
let readsEnd = true
talkPart.addEventListener('scroll', () => { readsEnd = isAtEnd() })
new ResizeObserver(() => { if (readsEnd) talkPart.scrollTop = talkPart.scrollHeight }).observe(talkPart)

const day = new Intl.DateTimeFormat(face.language, { dateStyle: 'long' })
function show(message: Message): Turn {
  const known = all.get(message.turn)
  const turn = known ?? { part: make('li'), answer: make('div', { className: 'answer' }), state: make('div', { className: 'state' }), message, text: '' }
  turn.message = message
  if (!known) {
    turn.part.append(
      // the way of the letters is that of what was said, and not of the word before it
      make('p', { className: 'said', dir: 'auto' }, make('span', { className: 'heard', dir: 'ltr' }, `${words('you')}: `), typed(message.said)),
      turn.answer, turn.state,
    )
    all.set(message.turn, turn)
  }
  // while it is written, the stream has more of it than the messages
  if (!isOpen(message.state) || message.answer.length > turn.text.length) write(turn, message.answer)
  showState(turn)
  return turn
}
function write(turn: Turn, text: string): void {
  // what is half there is drawn in another way than the whole
  const isWritten = isOpen(turn.message.state)
  if (turn.text === text && text !== '' && turn.isWritten === isWritten) return
  turn.isWritten = isWritten
  turn.text = text
  draw(turn.answer, text, isWritten)
  if (turn.text !== '') turn.state.classList.remove('dots')
}
function showState({ state, message, text }: Turn, isSlow = false): void {
  const { state: now } = message
  const said = now === 'works' ? (isSlow && text === '' ? words('state.slow') : null) : now === 'answered' || now === 'waits' || !hasWord(`state.${now}`) ? null : words(`state.${now}`)
  state.replaceChildren(...[
    said === null ? null : make('p', {}, said),
    now === 'failed' && message.canTryAgain ? make('button', { type: 'button', className: 'plain', onclick: () => void sayAgain() }, words('again')) : null,
    // the runs of a talk stand under its number
    now === 'failed' && talk !== null ? helps(talk) : null,
  ].filter((one) => one !== null))
  state.classList.toggle('dots', isOpen(now) && now !== 'held' && text === '')
}

/** In their order, with the day over the first one of each day but today. */
function arrange(): void {
  const sorted = [...all.entries()].sort(([one], [other]) => (one || Infinity) - (other || Infinity))
  all.clear()
  for (const [turn, one] of sorted) all.set(turn, one)
  let before = day.format(new Date(serverNow()))
  turns.replaceChildren(...sorted.flatMap(([, { part, message }]) => {
    const on = day.format(new Date(message.at))
    const isNew = on !== before
    before = on
    return isNew ? [make('li', { className: 'day' }, on), part] : [part]
  }))
}

/** How it stands after something has changed. */
function settle(): void {
  const last = newest()
  const busy = isBusy()
  sendButton.hidden = busy
  stopButton.hidden = !busy
  stopButton.disabled = isSending
  put(talkPart, { ariaBusy: busy })
  const isShut = face.state !== 'open' && all.size === 0
  writing.hidden = isShut || personForm !== null
  clearTimeout(slow)
  if (last?.message.state === 'works') slow = setTimeout(() => keepAtEnd(() => showState(last, true)), SLOW_MS)
  drawChoices()
}

function drawChoices(): void {
  const said = new Set([...all.values()].map(({ message }) => message.said))
  const left = face.questions.filter((one) => !said.has(one))
  // after the first message they stand in the way, so there are fewer of them
  const some = face.state !== 'open' && all.size === 0 ? [] : all.size === 0 ? left : left.slice(0, 2)
  const isQuiet = isBusy() || personForm !== null
  choices.replaceChildren(
    ...(isQuiet ? [] : some.map((one) => make('button', { type: 'button', dir: 'auto', onclick: () => void send(one) }, typed(one)))),
    ...(isQuiet || !face.canHandOver ? [] : [make('button', { type: 'button', onclick: openPerson }, words('person'))]),
  )
}

// --- What does not go on --------------------------------------------------------------------------------------------------------------

/** What stands there are words of the company itself, and not that something did not work. */
let isOfCompany = false
function say(...inside: Inside[]): void {
  isOfCompany = false
  keepAtEnd(() => notice.replaceChildren(...inside.filter((one) => one !== null && one !== false)), true)
}
const hush = (): void => notice.replaceChildren()

/** Whoever looks after the agent finds what went wrong with this number, when the visitor sends it along. */
const helps = (number: string): HTMLElement => make('p', { className: 'data number' }, words('helps', { number }))

/** In words, with the other way to the company when nothing can go on here. */
function sayWhy(error: unknown, again?: () => void): void {
  const { reason, say: ofCompany, number } = error instanceof Refusal ? error : new Refusal('line')
  const isShut = ['used_up', 'stopped', 'gone', 'away', 'limit'].includes(reason)
  if (reason === 'used_up' || reason === 'stopped') face = { ...face, state: reason }
  const why = ofCompany ?? (reason === 'used_up' && face.closed !== null ? face.closed : words(`not.${reason === 'empty' ? 'wrong' : reason}`, { most: face.mostLetters }))
  say(
    make('p', { dir: 'auto' }, typed(why)),
    (isShut || reason === 'line') && face.otherWay !== null && make('p', { dir: 'auto' }, typed(face.otherWay)),
    number !== null && helps(number),
    reason === 'over' && make('button', { type: 'button', className: 'plain', onclick: () => begin() }, words('newTalk')),
    (reason === 'line' || reason === 'too_fast') && again !== undefined && make('button', { type: 'button', className: 'plain', onclick: again }, words('again')),
  )
  isOfCompany = ofCompany !== null
}

// --- Writing --------------------------------------------------------------------------------------------------------------------------

/** The same message once more is the same for the Runtime: a line that broke off in between makes no second one. */
let kept: { text: string; key: string } | null = null
const keyOf = (text: string): string => (kept = kept?.text === text ? kept : { text, key: newKey() }).key
const newKey = (): string => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(18)))).replaceAll('+', '-').replaceAll('/', '_')

/** Many are answered at the moment: the same goes in a moment, by itself. */
async function patiently<T>(deed: () => Promise<T>): Promise<T> {
  for (let tries = 1; ; tries++) {
    try {
      return await deed()
    } catch (error) {
      if (!(error instanceof Refusal) || error.reason !== 'later' || tries === MOST_TRIES) throw error
      if (tries === 1) say(make('p', {}, words('not.later')))
      await new Promise((done) => setTimeout(done, (error.seconds ?? 2) * 1000 * (0.75 + Math.random() / 2)))
    }
  }
}

async function send(text: string): Promise<void> {
  if (isBusy()) return
  if (text.trim() === '') return field.focus()
  if ([...text].length > face.mostLetters) return sayWhy(new Refusal('too_long'))
  hush()
  isSending = true
  const isTyped = field.value === text
  if (isTyped) setField('')
  keepAtEnd(() => {
    show({ turn: 0, at: new Date(serverNow()).toISOString(), said: text, answer: '', state: 'works', canTryAgain: false })
    arrange()
    settle()
  }, true)
  tell(words('state.works'))
  try {
    const taken = await patiently(() => api.say(text, keyOf(text), talk))
    kept = null
    const { message } = all.get(0)!
    all.get(0)!.part.remove()
    all.delete(0)
    talk = taken.talk
    isSending = false
    hush()
    show({ ...message, turn: taken.turn })
    arrange()
    secret.tell()
    watch(0)
  } catch (error) {
    isSending = false
    all.get(0)?.part.remove()
    all.delete(0)
    if (field.value === '') setField(text)
    // nothing is written, and whoever walks through the page with a screen reader would read there that it is
    heard.textContent = ''
    sayWhy(error, () => void send(text))
    field.focus()
  }
  keepAtEnd(settle, true)
}

async function sayAgain(): Promise<void> {
  if (talk === null || isBusy()) return
  hush()
  isSending = true
  settle()
  try {
    await patiently(() => api.again(talk!))
    isSending = false
    const last = newest()!
    last.text = ''
    show({ ...last.message, state: 'works', answer: '' })
    // not from the beginning: there stands that it has failed
    watch(seen)
    tell(words('state.works'))
  } catch (error) {
    isSending = false
    sayWhy(error, () => void sayAgain())
  }
  keepAtEnd(settle)
}

// --- The answer, while it comes -------------------------------------------------------------------------------------------------------

/** Follows until no answer is open any more. A page that only stands there holds no line to the Runtime. */
function watch(after: number): void {
  unfollow?.()
  const here = talk!
  const end = follow<LiveEvent>(api.live(here), after, {
    onEvents: (events) => {
      if (talk !== here) return
      let isOver = false
      keepAtEnd(() => {
        for (const event of events) isOver = take(event) || isOver
      })
      if (isOver) void read()
    },
    onEnd: (why) => {
      unfollow = null
      void lost(why, here)
    },
  })
  unfollow = () => {
    end()
    unfollow = null
  }
}
/** True: the messages say more now. */
function take(event: LiveEvent): boolean {
  if (event.type === 'again') return true
  if (event.type === 'seen') {
    showTalk(event.talk)
    return false
  }
  const turn = all.get(event.turn)
  if (!turn) return true
  switch (event.type) {
    case 'turn.began':
      write(turn, '')
      return false
    case 'text':
      write(turn, turn.text.slice(0, event.from) + event.text)
      return false
    case 'state':
      turn.message = { ...turn.message, state: event.state }
      showState(turn)
      settle()
      return !isOpen(event.state)
    default:
      return true
  }
}

/** The messages as the Runtime has them. */
async function read(): Promise<void> {
  if (talk === null) return
  const here = talk
  try {
    const now = await api.messages(here)
    if (talk === here && !isSending) showTalk(now)
  } catch (error) {
    if (talk === here) await lost(error, here, () => void read())
  }
}
/** A talk can be over its days or deleted in another window while the agent is still there. */
async function lost(why: unknown, here: string, again?: () => void): Promise<void> {
  if (!(why instanceof Refusal) || why.reason !== 'gone') return sayWhy(why, again)
  try {
    const now = await api.look()
    if (talk !== here) return
    face = now.face
    begin()
    say(make('p', {}, words('not.deleted')))
  } catch (error) {
    sayWhy(error, again)
  }
}
function showTalk({ messages, hasEarlier, proofs: asked, events }: Talk): void {
  seen = events
  const before = newest()
  const wasOpen = before !== undefined && isOpen(before.message.state)
  keepAtEnd(() => {
    for (const message of messages) show(message)
    arrange()
    if (all.size <= messages.length) earlier.hidden = !hasEarlier
    drawProofs(asked)
    settle()
  })
  const last = newest()
  if (last && isOpen(last.message.state)) {
    if (!unfollow) watch(events)
    return
  }
  unfollow?.()
  if (last && wasOpen) tell(last.message.state === 'answered' ? last.answer.innerText : (last.state.firstElementChild?.textContent ?? ''))
}

earlier.onclick = async () => {
  const first = [...all.keys()][0]
  if (talk === null || first === undefined) return
  earlier.disabled = true
  try {
    const { messages, hasEarlier } = await api.messages(talk, first)
    const height = talkPart.scrollHeight
    for (const message of messages) show(message)
    arrange()
    earlier.hidden = !hasEarlier
    // what was read stays where it was
    talkPart.scrollTop += talkPart.scrollHeight - height
    if (!hasEarlier) all.values().next().value?.part.querySelector<HTMLElement>('.said')?.scrollIntoView({ block: 'nearest' })
  } catch (error) {
    sayWhy(error)
  }
  earlier.disabled = false
}

// --- A code by email, or a number -----------------------------------------------------------------------------------------------------

const asked = new Map<string, HTMLElement>()
/** Whoever stood in it goes on where they write, or on a telephone, where they read. */
function takeAway(id: string, part: HTMLElement): void {
  const stoodInIt = part.contains(document.activeElement)
  part.remove()
  asked.delete(id)
  if (stoodInIt) (isByTouch() || writing.hidden ? talkPart : field).focus()
}
function drawProofs(now: readonly Proof[]): void {
  for (const [id, part] of asked) {
    if (now.some((one) => one.id === id)) continue
    takeAway(id, part)
  }
  for (const proof of now) {
    if (asked.has(proof.id)) continue
    const part = proofPart(proof)
    asked.set(proof.id, part)
    proofs.append(part)
  }
}

function proofPart({ id, kind, label, nextAt }: Proof): HTMLElement {
  const isCode = kind === 'email'
  const [nameId, howId, saysId] = [`name-${id}`, `how-${id}`, `says-${id}`]
  const input = make('input', { id: nameId, type: 'text', enterKeyHint: 'go', autocomplete: isCode ? 'one-time-code' : 'off', inputMode: isCode ? 'numeric' : 'text', maxLength: isCode ? 12 : 200, required: true })
  input.setAttribute('aria-describedby', isCode ? `${howId} ${saysId}` : saysId)
  const says = make('p', { id: saysId, className: 'says', role: 'status' })
  const go = make('button', { type: 'submit' }, words('goOn'))
  const next = make('button', { type: 'button', className: 'plain' }, words('another'))
  const form = make('form', { className: 'proof' },
    make('label', { htmlFor: nameId }, typed(label ?? words('code'))),
    isCode && make('p', { id: howId }, words('code.how')),
    make('div', { className: 'line' }, input, go),
    says,
    isCode && next,
    // what comes now is about one person. The computer of a shop forgets it by itself
    !isShared && make('p', { className: 'data' }, words('proof.others')),
  )
  form.noValidate = true
  const lock = (locked: boolean): void => {
    go.disabled = locked
    input.readOnly = locked
  }
  form.onsubmit = async (event) => {
    event.preventDefault()
    if (go.disabled) return
    if (input.value.trim() === '') return input.focus()
    lock(true)
    says.textContent = ''
    try {
      const { result, left } = await api.prove(talk!, id, input.value)
      if (result === 'proven') {
        tell(words('proof.proven'))
        takeAway(id, form)
        // the agent hears that it can look now, without a word more from the visitor
        return void send(words(isCode ? 'code.typed' : 'number.typed'))
      }
      says.textContent = words(hasWord(`proof.${result}`) ? `proof.${result}` : 'proof.over', { left: left ?? 0 })
      if (result === 'wrong') input.select()
      else {
        go.hidden = true
        input.disabled = true
        next.hidden = true
      }
    } catch (error) {
      if (error instanceof Refusal && error.reason === 'gone') says.textContent = words('proof.over')
      else says.textContent = words(error instanceof Refusal && error.reason === 'too_fast' ? 'not.too_fast' : 'not.line')
    }
    lock(false)
    if (!input.disabled) input.focus()
  }

  /** Another code can be asked for after a while. */
  const wait = (until: number): void => {
    const seconds = Math.ceil((until - Date.now()) / 1000)
    next.disabled = seconds > 0
    next.textContent = seconds > 0 ? words('anotherSoon', { seconds }) : words('another')
    if (seconds > 0 && asked.get(id) === form) setTimeout(() => wait(until), 1000)
  }
  next.onclick = async () => {
    next.disabled = true
    try {
      wait(new Date((await api.codeAgain(talk!, id)).nextAt).getTime())
      says.textContent = words('anotherSent')
      input.value = ''
      input.focus()
    } catch (error) {
      if (error instanceof Refusal && error.seconds !== null) return wait(Date.now() + error.seconds * 1000)
      says.textContent = words(error instanceof Refusal && error.reason === 'gone' ? 'proof.over' : 'not.line')
      next.disabled = false
    }
  }
  if (isCode) setTimeout(() => wait(nextAt === null ? 0 : new Date(nextAt).getTime()))
  return form
}

// --- A person of the company ----------------------------------------------------------------------------------------------------------

let personForm: HTMLFormElement | null = null
function openPerson(): void {
  // what the company says to somebody in need, with the number of a helpline, stays while they write
  if (!isOfCompany) hush()
  const contact = make('input', { id: 'contact', type: 'text', autocomplete: isShared ? 'off' : 'email', maxLength: 200, dir: 'auto', enterKeyHint: 'next' })
  contact.setAttribute('aria-describedby', 'contact-how')
  const message = make('textarea', { id: 'message', rows: 3, dir: 'auto', value: field.value, enterKeyHint: 'enter' })
  const says = make('p', { className: 'says', role: 'alert' })
  const go = make('button', { type: 'submit', className: 'main' }, words('send'))
  const back = make('button', { type: 'button', className: 'plain', onclick: () => closePerson() }, words('back'))
  let key: { of: string; key: string } | null = null
  const form = make('form', { className: 'person', ariaLabel: words('person') },
    make('h2', {}, words('person')),
    make('label', { htmlFor: 'contact' }, words('person.contact')), make('p', { id: 'contact-how' }, words('person.contact.how')), contact,
    make('label', { htmlFor: 'message' }, words('person.message')), message,
    face.takesTalk && all.size > 0 && make('p', {}, words('person.talk')),
    says,
    make('div', { className: 'line' }, go, back),
  )
  form.noValidate = true
  form.onsubmit = async (event) => {
    event.preventDefault()
    if (go.disabled) return
    const [how, what] = [contact.value.trim(), message.value.trim()]
    if (how === '' || what === '') {
      says.textContent = words('person.missing')
      return (how === '' ? contact : message).focus()
    }
    if ([...what].length > face.mostLetters) {
      says.textContent = words('not.too_long', { most: face.mostLetters })
      return message.focus()
    }
    go.disabled = true
    says.textContent = ''
    const of = `${how}\n${what}`
    key = key?.of === of ? key : { of, key: newKey() }
    try {
      const help = await patiently(() => api.toPerson(how, what, key!.key, talk))
      if (field.value.trim() === what) setField('')
      closePerson()
      say(help !== null && make('p', { dir: 'auto' }, typed(help)), make('p', { dir: 'auto' }, typed(words('person.done', { contact: how }))))
    } catch (error) {
      const { reason, say: ofCompany } = error instanceof Refusal ? error : new Refusal('line')
      hush()
      says.textContent = ofCompany ?? words(`not.${reason === 'empty' ? 'wrong' : reason}`, { most: face.mostLetters })
      go.disabled = false
    }
  }
  form.onkeydown = (event) => {
    if (event.key !== 'Escape') return
    event.stopPropagation()
    closePerson()
  }
  // the form takes the room of what was said last, and whoever read that reads it still
  keepAtEnd(() => {
    personForm = form
    below.prepend(form)
    settle()
  })
  contact.focus({ preventScroll: true })
}
function closePerson(): void {
  keepAtEnd(() => {
    personForm?.remove()
    personForm = null
    settle()
  })
  if (writing.hidden) title.focus()
  else field.focus()
}

// --- Beginning again, and deleting ----------------------------------------------------------------------------------------------------

/** The page as at the beginning. What was said stays with the Runtime until it is deleted. */
function begin(focuses = true): void {
  unfollow?.()
  talk = null
  all.clear()
  turns.replaceChildren()
  // the last answer stands there too, for whoever hears the page
  heard.textContent = ''
  drawProofs([])
  earlier.hidden = true
  hush()
  settle()
  if (focuses && !writing.hidden) field.focus()
}

function openMore(isOpenNow: boolean): void {
  more.hidden = !isOpenNow
  put(moreButton, { ariaExpanded: isOpenNow })
  newButton.disabled = all.size === 0 || isBusy()
  deleteButton.disabled = secret.get() === null
}
moreButton.onclick = () => openMore(more.hidden === true)
newButton.onclick = () => {
  openMore(false)
  // whoever begins anew there is somebody else, as far as anybody knows
  if (isShared) secret.forget()
  begin()
}
deleteButton.onclick = () => {
  openMore(false)
  moreButton.focus()
  const yes = make('button', { type: 'button', className: 'danger' }, words('delete.yes'))
  yes.onclick = async () => {
    yes.disabled = true
    try {
      const { kept: stays } = await api.forget()
      secret.forget()
      begin()
      say(make('p', {}, words(stays > 0 ? 'delete.kept' : 'delete.done')))
    } catch (error) {
      // the Runtime knows nothing of this visitor
      if (error instanceof Refusal && error.reason === 'gone') {
        secret.forget()
        begin()
        return say(make('p', {}, words('delete.done')))
      }
      sayWhy(error, () => deleteButton.click())
    }
  }
  say(make('p', {}, words('delete.sure')), make('div', { className: 'line' }, yes, make('button', { type: 'button', className: 'plain', onclick: () => (hush(), field.focus()) }, words('delete.no'))))
  yes.focus()
}

// --- On a computer that several people use ---------------------------------------------------------------------------------------------

if (isShared) {
  let usedAt = Date.now()
  const asks = make('div', { className: 'notice', role: 'alert' })
  notice.after(asks)
  const use = (): void => {
    usedAt = Date.now()
    secret.used()
    if (!asks.hasChildNodes()) return
    const had = asks.contains(document.activeElement)
    asks.replaceChildren()
    if (had) (writing.hidden ? title : field).focus()
  }
  for (const sign of ['pointerdown', 'keydown', 'input', 'wheel']) document.addEventListener(sign, use, { passive: true })
  const look = (): void => {
    const isSomething = secret.get() !== null || field.value !== '' || personForm !== null
    // an answer can take longer than all of it. One that waits for the company can take days
    if (!isSomething || isSending || ['in_line', 'works'].includes(newest()?.message.state ?? '')) return use()
    const quiet = Date.now() - usedAt
    if (quiet < QUIET_MS - ASKS_MS) return
    if (quiet < QUIET_MS) {
      if (!asks.hasChildNodes()) keepAtEnd(() => asks.replaceChildren(make('p', {}, words('shared.asks')), make('button', { type: 'button', onclick: use }, words('shared.here'))), true)
      return
    }
    asks.replaceChildren()
    openMore(false)
    setField('')
    secret.forget()
    if (personForm) closePerson()
    begin(false)
  }
  setInterval(look, 5_000)
  // the clock of a page stands still while nobody sees it
  document.addEventListener('visibilitychange', look)
  addEventListener('pageshow', look)
}

// --- The keys, and the website around it ----------------------------------------------------------------------------------------------

function setField(text: string): void {
  field.value = text
  grow()
}
/** As high as what is written in it, up to a third of the window. */
function grow(): void {
  field.style.height = 'auto'
  field.style.height = `${Math.min(field.scrollHeight + 2, innerHeight / 3)}px`
}
field.oninput = grow
addEventListener('resize', grow)
field.onkeydown = (event) => {
  // the first Enter of an input method takes the word, and sends nothing
  if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return
  event.preventDefault()
  void send(field.value)
}
writing.onsubmit = (event) => {
  event.preventDefault()
  void send(field.value)
}
stopButton.onclick = async () => {
  if (talk === null) return
  stopButton.disabled = true
  try {
    await api.stop(talk)
    field.focus()
  } catch (error) {
    stopButton.disabled = false
    sayWhy(error)
  }
}

const parentSays = (message: WindowMessage['nexgile']): void => {
  if (isWindow && settings.site !== null && parent !== window) parent.postMessage({ nexgile: message } satisfies WindowMessage, settings.site)
}
closeButton.onclick = () => parentSays('close')
document.addEventListener('keydown', ({ key }) => {
  if (key !== 'Escape') return
  if (!more.hidden) {
    openMore(false)
    moreButton.focus()
  } else parentSays('close')
})
document.addEventListener('pointerdown', ({ target }) => {
  if (!more.hidden && !more.contains(target as Node) && !moreButton.contains(target as Node)) openMore(false)
})
window.addEventListener('message', ({ source, data }: MessageEvent<Partial<WindowMessage> | null>) => {
  if (source !== parent || data?.nexgile !== 'opened') return
  talkPart.scrollTop = talkPart.scrollHeight
  // on a telephone the keyboard would lie over everything
  const first = isByTouch() || writing.hidden ? title : field
  first.focus()
  // Safari gives the keyboard to nothing in a frame that was hidden a moment ago, until it has drawn the frame once
  if (document.activeElement !== first) requestAnimationFrame(() => document.activeElement === document.body && first.focus())
})

/** What was said before, with the browser of the same visitor. */
async function goOn(): Promise<void> {
  if (secret.get() === null || isSending) return
  try {
    const now = await api.look()
    face = now.face
    if (now.talk !== talk) {
      begin()
      talk = now.talk
    }
    await read()
    settle()
    if (now.handedOver && !notice.hasChildNodes()) say(make('p', { dir: 'auto' }, words('person.there')))
    talkPart.scrollTop = talkPart.scrollHeight
  } catch (error) {
    sayWhy(error, () => void goOn())
  }
}
secret.onChange(() => {
  if (secret.get() === null) return begin()
  void goOn()
})
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && talk !== null && !unfollow && !isSending) void read()
})

settle()
if (face.state !== 'open') sayWhy(new Refusal(face.state))
parentSays('ready')
void goOn()
