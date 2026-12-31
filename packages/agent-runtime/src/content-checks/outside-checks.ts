/**
 * Checks of others, such as the content filter of a cloud vendor. Off until an area names one, because it sends texts to
 * another company, or to a server of the company itself. It gets the text after our own checks: values that the area hides are hidden from it too.
 *
 * An outside check can hide more, mark, let a person decide, or refuse. It cannot let through what a rule here holds back.
 */

import type { Follow } from '@nexgile/agent-spec/content-rules'
import type { CheckFinding, ContentAbout, ContentHarm, FoundKind, ContentMarkKind, ContentPlace, ContentShape, HarmLevel, HarmRule, Json, JudgedFinding, Judging, OfTexts } from '../contracts/index.ts'
import type { ContentPolicy } from './policy.ts'

export interface OutsideCheckRequest {
  areaId: string
  caseId: string
  place: ContentPlace
  /** The rules that hold for this text. */
  policy: ContentPolicy
  /** Whether the rules let a kind through here, or a person has allowed it. */
  letsThrough(kind: ContentShape): boolean
  about: ContentAbout
  /** All texts of one value, in their order: the name of a field before what stands in it. */
  texts: readonly string[]
  /** Which of them the package says itself: the instructions of an agent, and what its tools do. */
  ofPackage: ReadonlySet<number>
  /** The labels that a model needs to look at them. */
  modelLabels: readonly string[]
  /** Whose texts they are, for the rules about classes such as PROTECTED: a model or a server that may not have them gets none. */
  of?: OfTexts | undefined
  /** The whole value with these texts in it. */
  value(): Promise<Json>
  /** Fires when the time is over or the run was stopped. */
  signal: AbortSignal
}

export interface OutsideCheckAnswer {
  /** A text that must not go on. The words are for the record: never quote the text in them. */
  refuse?: { reason: string; forPeople?: true }
  /** What it said beside all that. `ask`: a person decides. */
  said?: Pick<CheckFinding, 'says' | 'reason'>
  /** `text`: -1 for all of them together. `by`: what the record calls it, instead of the name of the check. `raises`: whether the next action waits for a person, instead of what the area says for the kind. */
  marks?: ReadonlyArray<{ kind: ContentMarkKind; text: number; by?: string; raises?: boolean }>
  /** Values to hide, by their place in one of the texts. */
  values?: ReadonlyArray<{ kind: FoundKind; text: number; start: number; end: number }>
  /** What can hurt people. `text`: -1 for all of them together. `least`: what follows at least, where the area says less for it. */
  harms?: ReadonlyArray<{ harm: ContentHarm; level: HarmLevel; text: number; least: HarmRule }>
  /** Rules in words that a sentence of one of the texts is against (GRD-4), and what follows from each. */
  rules?: ReadonlyArray<{ name: string; follow: Follow; reason: string | null; text: number; judged: Omit<JudgedFinding, 'path'> }>
  /** It did not look at everything. What it found holds, and for the rest it counts as one that could not be asked. */
  isPartial?: boolean
  /** Why it did not, for the person who decides. `isForGood`: it will not look at this text later either, so nothing waits for it. */
  notDone?: { reason: string; isForGood: boolean }
  /** What the model has done for this answer, for a page that shows it. `without`: why it did not judge all of it. */
  judging?: Judging
}

export interface OutsideCheck {
  /** As the area and the record name it. */
  readonly name: string
  readonly places: ReadonlySet<ContentPlace>
  /** Whether it has anything to do for this area in this place, by the rules that hold for the text. Without it: always. */
  isFor?(areaId: string, place: ContentPlace, policy: ContentPolicy): boolean
  /** It looks for what the area has written itself, so it is asked about the answer of an agent too. */
  readonly isOwn?: boolean
  /** It hides nothing, and takes its time: it is asked at once, beside the others, and does not see what one of them wants hidden. */
  readonly isBeside?: boolean
  /** It is a server that the settings file names. It is not asked where a value may not leave the Runtime (`onlyHere`). */
  readonly isServer?: boolean
  /** Its answer refuses and hides nothing here, whatever the text is, also when it cannot be reached: it only marks. Without it: it may. */
  onlyMarks?(areaId: string, place: ContentPlace, policy: ContentPolicy): boolean
  /**
   * It looks at the value as a whole: it is asked also when no text stands in it, and every number is a text for it. Without it: only a number
   * that could be a card, or that the area looks for.
   */
  readonly takesValues?: boolean
  /**
   * What follows when it cannot be asked. `wait`: the whole check rejects with `CheckAway`, so the work waits until it is back. Without it: what
   * the area says for all checks that fail.
   */
  whenAway?(areaId: string, policy: ContentPolicy): 'go_on' | 'ask' | 'wait'
  readonly timeoutMs: number
  /** Asked again after a restart, so it must not change anything. An error counts as "could not be reached". */
  check(request: OutsideCheckRequest): Promise<OutsideCheckAnswer>
}
