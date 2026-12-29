/**
 * A computer that an agent works on for the time of a step (SBX-4, #2075): a sealed box with a browser that stays open from one act to the next.
 * The service of the boxes keeps it, so it lives on when a copy of the Runtime ends. docs/agents/computer.md is the guide.
 *
 * What is done in it can change something at a site. So an act has a key and is done once, and what sends, buys, deletes or accepts terms is not
 * done before a person has said yes: the box says so itself, whatever its caller knows.
 */
import type { BoxRefusal } from './boxes.ts'

/** What a person said yes to: the seal of the answer that asked, and what the page itself had asked, "Really delete?". */
export interface ComputerYes {
  seal: string
  says: readonly string[]
}

export type ComputerAct =
  | { do: 'look' }
  | { do: 'open'; address: string; yes?: ComputerYes }
  /** `on`: the name of what stands on the page, as a person reads it. */
  | { do: 'press' | 'enter'; on: string; yes?: ComputerYes }
  | { do: 'fill' | 'choose'; on: string; with: string }
  /** `bytes`: in base64. */
  | { do: 'attach'; on: string; name: string; type: string; bytes: string }
  | { do: 'back' }
  | { do: 'tab'; tab: number; close?: boolean }
  /** `site`: the host that the sign-in belongs to. No other page gets it. */
  | { do: 'sign_in'; site: string; name: string; password: string }
  | { do: 'code'; code: string }
  | ComputerHand

/** What a person does with their own hands: a place of the picture, a text for the field that has the focus, a key. */
export type ComputerHand =
  | { do: 'point'; x: number; y: number; yes?: ComputerYes }
  | { do: 'type'; text: string }
  | { do: 'key'; name: ComputerKey; yes?: ComputerYes }
  | { do: 'scroll'; down: number }
export const COMPUTER_KEYS = ['Enter', 'Tab', 'Shift+Tab', 'Escape', 'Backspace', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'Space'] as const
export type ComputerKey = (typeof COMPUTER_KEYS)[number]

/**
 * One act. `by: 'person'`: they press it themselves, so nobody is asked. `self`: a person who may say yes to nothing here, because they have started
 * the work: they can sign in, and what would send, buy, delete or accept something asks as it does with an agent. `aim`: it only shows what the act is
 * about, and does nothing.
 */
export type ComputerAsk = ComputerAct & { by: 'agent' | 'person' | 'self'; aim?: boolean }

export const COMPUTER_REASONS = ['send', 'buy', 'delete', 'terms'] as const
export type ComputerReason = (typeof COMPUTER_REASONS)[number]
/** Why a person has to say yes, and to what. */
export interface ComputerAsks {
  for: ComputerReason
  on: string
  /** What the form holds, field by field. A password is never told. */
  fields: ReadonlyArray<{ name: string; value: string }>
  /** Where it goes, `POST portal.example.com/orders`. Null: the browser does not know it before. */
  to: string | null
  says: readonly string[]
  seal: string
}

export interface ComputerPlace { x: number; y: number; w: number; h: number }
/** The page as a person would see it now. */
export interface ComputerSight {
  /** PNG. Fields for passwords are black in it already. */
  picture: Uint8Array
  width: number
  height: number
  /** What the act is about. */
  mark: ComputerPlace | null
  /** Each word in sight, so that what is hidden from somebody can be covered. */
  words: ReadonlyArray<ComputerPlace & { text: string }>
  /** There are more words than these. */
  isCut: boolean
}
export interface ComputerPage {
  address: string
  title: string
  text: string
  controls: ReadonlyArray<{ kind: string; name: string; value?: string }>
  tabs: ReadonlyArray<{ title: string; address: string }>
  /** Which of them it is, from 1 on. */
  here: number
}

export interface ComputerSaid {
  kind: 'said'
  /** `asks`: not done, a person has to say yes first. `stopped`: not done, or not to its end, and `why` says it. `code`: the site asks for a code that only a person has. */
  end: 'done' | 'asks' | 'stopped' | 'code'
  why: string | null
  asks: ComputerAsks | null
  page: ComputerPage
  sight: ComputerSight | null
  /** What the keyboard is at. `isField`: it takes a text. */
  focus: { name: string; isField: boolean; isSecret: boolean } | null
  /** One that the site gave with this act. */
  file: { name: string; bytes: Uint8Array } | null
  /** Hosts that the pages wanted and that are on no list. */
  refused: readonly string[]
  notes: readonly string[]
  /** The page held words that nobody can see, such as white ones on white. They are left out of its text. */
  hadUnseen: boolean
  /** What another box needs to go on from here: it holds what a site remembers of the visitor, so it is kept like a secret. Null: nothing new. */
  saved: string | null
}
/**
 * `gone`: there is no such computer any more. Whether the act was done, nobody knows, unless its answer had come before. `isUnclear`: it gave an answer
 * that nobody here can read, as a program of another version does.
 */
export type ComputerAnswer = ComputerSaid | { kind: 'gone'; why: string; isUnclear?: true } | { kind: 'away'; why: string }

export interface ComputerCall {
  /** Of the area, the run, the step and how often it was begun. */
  id: string
  /** Through which connection it goes out. The service does not get to know it: only a web that is made up for a test asks whose it is. */
  of?: { areaId: string; connection: string }
  sites: readonly string[]
  never: readonly string[]
  /** The sites that get what is filled in. */
  forms: readonly string[]
  /** Controls that send something and need no question. Buying, deleting and accepting terms always need one. */
  free: readonly string[]
  language: string | null
  saved: string | null
  /** So long it is kept without an act, in seconds. */
  keepSeconds: number
}
export type ComputerOpened = { kind: 'open'; isNew: boolean; startMs: number } | { kind: 'refused'; code: BoxRefusal; message: string }

/** The service, as far as it keeps computers. */
export interface Computers {
  /**
   * Begins a computer, or finds the one with this number.
   *
   * - Repeat: the same computer. It is not begun twice.
   * - Restart: as a repeat. The service keeps it while the Runtime is away, for `keepSeconds` at most.
   * - Cancel: the promise rejects. A computer that had begun meanwhile is found the next time, or ends by itself.
   */
  open(call: ComputerCall, signal?: AbortSignal): Promise<ComputerOpened>
  /**
   * Does one act. Acts of one computer are done one after the other.
   *
   * - Repeat: an act with the same key is done once. Whoever asks again gets the same answer.
   * - Restart: as a repeat.
   * - Cancel: the promise rejects, and the act goes on in the box. Whoever asks again with the key gets its answer.
   */
  act(id: string, key: string, ask: ComputerAsk, signal?: AbortSignal): Promise<ComputerAnswer>
  /**
   * Ends it with everything in it.
   *
   * - Repeat: nothing happens.
   * - Restart: it is ended again, or ends by itself.
   * - Cancel: it cannot be cancelled.
   */
  close(id: string): Promise<void>
}
