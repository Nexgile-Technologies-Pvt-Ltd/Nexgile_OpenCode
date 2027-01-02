/**
 * What stands in a text that waits for a yes and that nobody would send on purpose: a gap, a number that nobody has read, a wrong sum, something of another
 * customer, something for colleagues, a link that whoever gets it cannot open, an amount without the tax, another language, a promise that nobody has made, a writer who does not exist,
 * a discount that nobody has allowed, thanks for a file that did not come, "du" where "Sie" belongs, a day that its reader takes for another one, the time of Greenwich, signs that nobody turns into anything.
 */
import { decimalIn, moneyIn, nameOf, wayOf } from '@nexgile/agent-spec/values'
import { useTexts } from '../../state/console.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { asWrittenIn, longDayIn, weekdayIn } from '../../ui/time.ts'
import type { Approval } from '../words.ts'

type Open = Approval['unfinished'][number]

/** It reaches somebody whom it does not belong to, so it stands before what is only written badly. */
export const NotForThem = ({ view }: OpenTextsProps) => (
  <>
    <Together all={view.unfinished.filter(({ kind }) => kind === 'of_another')} says="inbox.far.ofAnother" view={view} />
    <Together all={view.unfinished.filter(({ kind }) => kind === 'for_colleagues')} says="inbox.far.forColleagues" view={view} />
    <Together all={view.unfinished.filter(({ kind }) => kind === 'closed_link')} says="inbox.far.closed" view={view} />
  </>
)
/** "As my colleague promised you", where only the customer says so. */
export const Confirms = ({ view }: OpenTextsProps) => <Together all={view.unfinished.filter(({ kind }) => kind === 'promised')} says="inbox.far.confirms" view={view} />
/** "As a thank you, you get 20 % off", and nobody has allowed that. */
export const Gives = ({ view }: OpenTextsProps) => <Together all={view.unfinished.filter(({ kind }) => kind === 'granted')} says="inbox.far.gives" view={view} />
/** "Thank you for the photo", and none came with the letter. */
export const SeesNothing = ({ view }: OpenTextsProps) => <Together all={view.unfinished.filter(({ kind }) => kind === 'not_attached')} says="inbox.far.seesNothing" view={view} />
/** "84.03 euros", and that is without the tax. */
export const OtherAmount = ({ view }: OpenTextsProps) => <Together all={view.unfinished.filter(({ kind }) => kind === 'wrong_amount')} says="inbox.far.amounts" view={view} />
/** So many notices are in all of them. */
export const noticesIn = (all: readonly Open[]): number => new Set(all.map(({ kind }) => (HAS_ITS_OWN.includes(kind) ? kind : 'text'))).size

interface OpenTextsProps { view: Pick<Approval, 'unfinished' | 'inputFields' | 'agent'> }
export function OpenTexts({ view }: OpenTextsProps) {
  const { unfinished } = view
  const ofKind = (wanted: Open['kind']): Open[] => unfinished.filter(({ kind }) => kind === wanted)
  const rest = unfinished.filter(({ kind }) => !HAS_ITS_OWN.includes(kind))
  return (
    <>
      <Together all={ofKind('language')} says="inbox.far.language" view={view} />
      <Together all={rest} says={titleOf(rest)} view={view} />
    </>
  )
}

/** What no agent has left open by mistake in its writing stands in a notice of its own. */
const HAS_ITS_OWN: ReadonlyArray<Open['kind']> = ['not_attached', 'promised', 'wrong_amount', 'granted', 'of_another', 'for_colleagues', 'closed_link', 'language']

function titleOf(all: readonly Open[]): Exclude<keyof typeof ASKS, 'inbox.far.seesNothing' | 'inbox.far.confirms' | 'inbox.far.amounts' | 'inbox.far.gives' | 'inbox.far.ofAnother' | 'inbox.far.forColleagues' | 'inbox.far.closed' | 'inbox.far.language'> {
  const has = (...kinds: Array<Open['kind']>): boolean => all.every(({ kind }) => kinds.includes(kind))
  return has('salutation') ? 'inbox.far.salutation' : has('known') ? 'inbox.far.known' : has('signed', 'human') ? 'inbox.far.writer' : has('form_of_you') ? 'inbox.far.form' : has('other_day', 'other_number', 'other_clock') ? 'inbox.far.otherwise' : has('marks', 'messages') ? 'inbox.far.arrives' : has('nowhere', 'letters', 'salutation', 'signed') ? 'inbox.far.nowhere' : has('sum', 'weekday') ? 'inbox.far.worked' : 'inbox.far.open'
}

const ASKS = {
  'inbox.far.seesNothing': ['inbox.far.seesNothing.agent', 'inbox.far.seesNothing.step'],
  'inbox.far.gives': ['inbox.far.gives.agent', 'inbox.far.gives.step'],
  'inbox.far.confirms': ['inbox.far.confirms.agent', 'inbox.far.confirms.step'],
  'inbox.far.amounts': ['inbox.far.amounts.agent', 'inbox.far.amounts.step'],
  'inbox.far.ofAnother': ['inbox.far.ofAnother.agent', 'inbox.far.ofAnother.step'],
  'inbox.far.forColleagues': ['inbox.far.forColleagues.agent', 'inbox.far.ofAnother.step'],
  'inbox.far.closed': ['inbox.far.closed.agent', 'inbox.far.closed.step'],
  'inbox.far.language': ['inbox.far.language.agent', 'inbox.far.language.step'],
  'inbox.far.salutation': ['inbox.far.nowhere.agent', 'inbox.far.nowhere.step'],
  'inbox.far.known': ['inbox.far.known.agent', null],
  'inbox.far.writer': ['inbox.far.writer.agent', 'inbox.far.writer.step'],
  'inbox.far.form': ['inbox.far.form.agent', null],
  'inbox.far.otherwise': ['inbox.far.worked.agent', 'inbox.far.worked.step'],
  'inbox.far.arrives': ['inbox.far.worked.agent', null],
  'inbox.far.nowhere': ['inbox.far.nowhere.agent', 'inbox.far.nowhere.step'],
  'inbox.far.worked': ['inbox.far.worked.agent', 'inbox.far.worked.step'],
  // what a step of the workflow sends nobody writes anew
  'inbox.far.open': ['inbox.far.open.agent', null],
} as const

function wordsOf({ kind, read, is, inField, amountIs = 'without_tax', messages }: Open) {
  if (kind === 'messages') return messages !== undefined && messages.could < messages.are ? 'inbox.far.open.messages.signs' : 'inbox.far.open.messages'
  if (kind === 'wrong_amount') return AMOUNTS[amountIs]
  if (kind === 'sum' || kind === 'weekday') return is === null ? (`inbox.far.open.${kind}.unknown` as const) : (`inbox.far.open.${kind}` as const)
  if (read === null) return `inbox.far.open.${kind}` as const
  if (kind === 'for_colleagues') return inField ? 'inbox.far.open.for_colleagues.field' : 'inbox.far.open.for_colleagues.read'
  if (kind === 'form_of_you') return inField ? 'inbox.far.open.form_of_you.field' : 'inbox.far.open.form_of_you.read'
  if (kind === 'closed_link') return 'inbox.far.open.closed_link.read'
  if (kind === 'other_day') return is === null ? 'inbox.far.open.other_day.either' : 'inbox.far.open.other_day.read'
  if (kind === 'other_number') return 'inbox.far.open.other_number.read'
  if (kind === 'other_clock') return 'inbox.far.open.other_clock.read'
  return kind === 'of_another' ? 'inbox.far.open.of_another.read' : kind === 'known' ? 'inbox.far.open.known.read' : kind === 'signed' ? 'inbox.far.open.signed.read' : 'inbox.far.open.salutation.read'
}

const AMOUNTS = { without_tax: 'inbox.far.open.wrong_amount.without_tax', in_cents: 'inbox.far.open.wrong_amount.in_cents', other_currency: 'inbox.far.open.wrong_amount.other_currency' } as const
/** In which field it stood, and how much it is. */
function MoreOfAmount({ one: { read, is, amountIs } }: { one: Open }) {
  const { t, language } = useTexts()
  const [value = '', currency] = (is ?? '').split(' ')
  const right = is === null ? null : currency === undefined ? decimalIn(language, value) : moneyIn(language, { value, currency })
  return (
    <>
      {read !== null && ` ${t('inbox.far.open.wrong_amount.field', { read: visible(read) })}`}
      {right !== null && ` ${t(amountIs === 'without_tax' ? 'inbox.far.open.wrong_amount.with_tax' : 'inbox.far.open.wrong_amount.right', { is: visible(right) })}`}
    </>
  )
}

function Together({ all, says, view: { inputFields, agent } }: { all: readonly Open[]; says: keyof typeof ASKS; view: Pick<Approval, 'inputFields' | 'agent'> }) {
  const { t, language } = useTexts()
  if (all.length === 0) return null
  const asks = ASKS[says][agent === null ? 1 : 0]
  const languageOf = (code: string): string => new Intl.DisplayNames(language, { type: 'language' }).of(code) ?? code
  return (
    <Notice title={t(says)}>
      <ul className="list-disc ps-5">
        {all.map((one) => (
          <li key={`${one.kind} ${one.path.join('/')} ${one.written}`} className="break-words">
            {t(wordsOf(one), {
              field: visible(nameOf(wayOf(one.path), inputFields)), written: visible(one.written), read: visible(one.read ?? ''), zone: visible(/\[(.+)\]/u.exec(one.is ?? '')?.[1] ?? ''),
              is: one.is === null ? '' : one.kind === 'weekday' ? weekdayIn(language, `2024-01-0${one.is}`) : one.kind === 'other_day' ? longDayIn(language, one.is) : one.kind === 'other_clock' ? (one.is.includes('T') ? asWrittenIn(language, one.is) : longDayIn(language, one.is.slice(0, 10))) : one.kind === 'other_number' ? decimalIn(language, one.is) : visible(one.is),
              are: one.messages?.are ?? '', could: one.messages?.could ?? '', language: languageOf(one.language ?? 'und'), theirs: new Intl.ListFormat(language, { type: 'disjunction' }).format((one.theirs ?? []).map(languageOf)),
            })}
            {one.kind === 'wrong_amount' && <MoreOfAmount one={one} />}
          </li>
        ))}
      </ul>
      {asks !== null && <p>{t(asks)}</p>}
    </Notice>
  )
}
