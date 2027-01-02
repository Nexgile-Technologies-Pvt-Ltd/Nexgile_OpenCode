/** What stands in a text that waits for a yes and that nobody would send on purpose: a gap, a number that nobody has read, a wrong sum, something of another customer, another language. */
import { nameOf, wayOf } from '@nexgile/agent-spec/values'
import { useTexts } from '../../state/console.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { weekdayIn } from '../../ui/time.ts'
import type { Approval } from '../words.ts'

type Open = Approval['unfinished'][number]

/** It reaches somebody whom it does not belong to, so it stands before what is only written badly. */
export const OfAnother = ({ view }: OpenTextsProps) => <Together all={view.unfinished.filter(({ kind }) => kind === 'of_another')} says="inbox.far.ofAnother" view={view} />
/** So many notices are in both. */
export const noticesIn = (all: readonly Open[]): number => new Set(all.map(({ kind }) => (kind === 'of_another' || kind === 'language' ? kind : 'text'))).size

interface OpenTextsProps { view: Pick<Approval, 'unfinished' | 'inputFields' | 'agent'> }
export function OpenTexts({ view }: OpenTextsProps) {
  const { unfinished } = view
  const rest = unfinished.filter(({ kind }) => kind !== 'of_another' && kind !== 'language')
  return (
    <>
      <Together all={unfinished.filter(({ kind }) => kind === 'language')} says="inbox.far.language" view={view} />
      <Together all={rest} says={titleOf(rest)} view={view} />
    </>
  )
}

function titleOf(all: readonly Open[]): Exclude<keyof typeof ASKS, 'inbox.far.ofAnother' | 'inbox.far.language'> {
  const has = (...kinds: Array<Open['kind']>): boolean => all.every(({ kind }) => kinds.includes(kind))
  return has('salutation') ? 'inbox.far.salutation' : has('nowhere', 'letters', 'salutation') ? 'inbox.far.nowhere' : has('sum', 'weekday') ? 'inbox.far.worked' : 'inbox.far.open'
}

const ASKS = {
  'inbox.far.ofAnother': ['inbox.far.ofAnother.agent', 'inbox.far.ofAnother.step'],
  'inbox.far.language': ['inbox.far.language.agent', 'inbox.far.language.step'],
  'inbox.far.salutation': ['inbox.far.nowhere.agent', 'inbox.far.nowhere.step'],
  'inbox.far.nowhere': ['inbox.far.nowhere.agent', 'inbox.far.nowhere.step'],
  'inbox.far.worked': ['inbox.far.worked.agent', 'inbox.far.worked.step'],
  // what a step of the workflow sends nobody writes anew
  'inbox.far.open': ['inbox.far.open.agent', null],
} as const

function wordsOf({ kind, read, is }: Open) {
  if (kind === 'sum' || kind === 'weekday') return is === null ? (`inbox.far.open.${kind}.unknown` as const) : (`inbox.far.open.${kind}` as const)
  if (read === null) return `inbox.far.open.${kind}` as const
  return kind === 'of_another' ? 'inbox.far.open.of_another.read' : 'inbox.far.open.salutation.read'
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
