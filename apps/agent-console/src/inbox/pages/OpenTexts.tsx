/**
 * What stands in a text that waits for a yes and that nobody would send on purpose: a gap, a number that nobody has read, a wrong sum, something of another
 * customer, something for colleagues, another language, a promise that nobody has made, a writer who does not exist,
 * thanks for a file that did not come, "du" where "Sie" belongs.
 */
import { nameOf, wayOf } from '@nexgile/agent-spec/values'
import { useTexts } from '../../state/console.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { weekdayIn } from '../../ui/time.ts'
import type { Approval } from '../words.ts'

type Open = Approval['unfinished'][number]

/** It reaches somebody whom it does not belong to, so it stands before what is only written badly. */
export const NotForThem = ({ view }: OpenTextsProps) => (
  <>
    <Together all={view.unfinished.filter(({ kind }) => kind === 'of_another')} says="inbox.far.ofAnother" view={view} />
    <Together all={view.unfinished.filter(({ kind }) => kind === 'for_colleagues')} says="inbox.far.forColleagues" view={view} />
  </>
)
/** "As my colleague promised you", where only the customer says so. */
export const Confirms = ({ view }: OpenTextsProps) => <Together all={view.unfinished.filter(({ kind }) => kind === 'promised')} says="inbox.far.confirms" view={view} />
/** "Thank you for the photo", and none came with the letter. */
export const SeesNothing = ({ view }: OpenTextsProps) => <Together all={view.unfinished.filter(({ kind }) => kind === 'not_attached')} says="inbox.far.seesNothing" view={view} />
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
const HAS_ITS_OWN: ReadonlyArray<Open['kind']> = ['not_attached', 'promised', 'of_another', 'for_colleagues', 'language']

function titleOf(all: readonly Open[]): Exclude<keyof typeof ASKS, 'inbox.far.seesNothing' | 'inbox.far.confirms' | 'inbox.far.ofAnother' | 'inbox.far.forColleagues' | 'inbox.far.language'> {
  const has = (...kinds: Array<Open['kind']>): boolean => all.every(({ kind }) => kinds.includes(kind))
  return has('salutation') ? 'inbox.far.salutation' : has('known') ? 'inbox.far.known' : has('signed', 'human') ? 'inbox.far.writer' : has('form_of_you') ? 'inbox.far.form' : has('nowhere', 'letters', 'salutation', 'signed') ? 'inbox.far.nowhere' : has('sum', 'weekday') ? 'inbox.far.worked' : 'inbox.far.open'
}

const ASKS = {
  'inbox.far.seesNothing': ['inbox.far.seesNothing.agent', 'inbox.far.seesNothing.step'],
  'inbox.far.confirms': ['inbox.far.confirms.agent', 'inbox.far.confirms.step'],
  'inbox.far.ofAnother': ['inbox.far.ofAnother.agent', 'inbox.far.ofAnother.step'],
  'inbox.far.forColleagues': ['inbox.far.forColleagues.agent', 'inbox.far.ofAnother.step'],
  'inbox.far.language': ['inbox.far.language.agent', 'inbox.far.language.step'],
  'inbox.far.salutation': ['inbox.far.nowhere.agent', 'inbox.far.nowhere.step'],
  'inbox.far.known': ['inbox.far.known.agent', null],
  'inbox.far.writer': ['inbox.far.writer.agent', 'inbox.far.writer.step'],
  'inbox.far.form': ['inbox.far.form.agent', null],
  'inbox.far.nowhere': ['inbox.far.nowhere.agent', 'inbox.far.nowhere.step'],
  'inbox.far.worked': ['inbox.far.worked.agent', 'inbox.far.worked.step'],
  // what a step of the workflow sends nobody writes anew
  'inbox.far.open': ['inbox.far.open.agent', null],
} as const

function wordsOf({ kind, read, is, inField }: Open) {
  if (kind === 'sum' || kind === 'weekday') return is === null ? (`inbox.far.open.${kind}.unknown` as const) : (`inbox.far.open.${kind}` as const)
  if (read === null) return `inbox.far.open.${kind}` as const
  if (kind === 'for_colleagues') return inField ? 'inbox.far.open.for_colleagues.field' : 'inbox.far.open.for_colleagues.read'
  if (kind === 'form_of_you') return inField ? 'inbox.far.open.form_of_you.field' : 'inbox.far.open.form_of_you.read'
  return kind === 'of_another' ? 'inbox.far.open.of_another.read' : kind === 'known' ? 'inbox.far.open.known.read' : kind === 'signed' ? 'inbox.far.open.signed.read' : 'inbox.far.open.salutation.read'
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
              field: visible(nameOf(wayOf(one.path), inputFields)), written: visible(one.written), read: visible(one.read ?? ''),
              is: one.is === null ? '' : one.kind === 'weekday' ? weekdayIn(language, `2024-01-0${one.is}`) : visible(one.is),
              language: languageOf(one.language ?? 'und'), theirs: new Intl.ListFormat(language, { type: 'disjunction' }).format((one.theirs ?? []).map(languageOf)),
            })}
          </li>
        ))}
      </ul>
      {asks !== null && <p>{t(asks)}</p>}
    </Notice>
  )
}
