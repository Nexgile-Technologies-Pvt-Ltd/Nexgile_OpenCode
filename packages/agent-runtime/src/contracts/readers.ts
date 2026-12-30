/**
 * A browser that opens pages of a website for a knowledge base and gives back what a person would see there (KNW-3, #2157). It stands in a sealed box that
 * reaches nothing at all, not even the website: whatever a page asks for is wanted from the Runtime, which fetches it by the rules of the source and gives it
 * to the box. docs/agents/knowledge-bases.md#websites-that-need-their-scripts is the guide.
 *
 * What happens in it changes nothing outside of it. So a page whose browser is gone can be opened again in another one.
 */
import type { BoxRefusal } from './boxes.ts'

/** So the program in the box is called that keeps this browser (`BoxCall.language`). */
export const READER = 'reader'
/** Pages that one of them opens at the same time. */
export const READER_LANES = 2

export const PART_KINDS = ['page', 'frame', 'script', 'style', 'data', 'picture', 'font'] as const
/** Something that a page asks for. Every word of it comes from the page. */
export interface PartWanted {
  number: number
  kind: (typeof PART_KINDS)[number]
  address: string
  method: string
  headers: Readonly<Record<string, string>>
  body: string | null
}
export interface PartGiven {
  number: number
  /** Null: there was no answer, or nobody may ask for it. */
  status: number | null
  headers: Readonly<Record<string, string>>
  /** In base64. */
  bytes: string
}

export interface PageBegin {
  do: 'begin'
  address: string
  /** The page as the website gives it to everybody. */
  document: Omit<PartGiven, 'number'>
  /** An element that has to be there before the page is read, `main article`. */
  waitsFor: string | null
  /** A page that goes on without an end is read until it has so many links. */
  most: number
  withPicture: boolean
  /** So long the website wants to be left alone between two answers. */
  pauseMs: number
}
export type ReaderAsk =
  | PageBegin
  /** What the page wants next, or its end. Without either of them, an answer comes after this time. */
  | { do: 'next'; ms: number }
  | { do: 'give'; parts: readonly PartGiven[] }
  /** Nobody waits for this page any more. */
  | { do: 'end' }

export type PageSeen =
  | {
      how: 'read'
      /** What a person sees, without a script. What nobody sees is marked as `hidden`. */
      html: string
      /** A page can write another address into the browser without leading there. */
      address: string
      tookMs: number
      words: number
      /** False: it never became quiet, or took too long. This is what stood there then. */
      isWhole: boolean
      asksToSignIn: boolean
      /** JPEG, in base64: the beginning of the page as the browser saw it. */
      picture: string | null
    }
  | { how: 'moved'; to: string }
  /** The element for which it was to wait did not come. */
  | { how: 'missing' }
  /** It needs more memory than one page may have. */
  | { how: 'heavy' }
  /** It never answered, or the browser broke. */
  | { how: 'broken' }

export interface ReaderSaid {
  kind: 'said'
  wants: PartWanted[]
  end: PageSeen | null
}
/** `gone`: there is no such browser any more. `away`: the service of the boxes does not answer. */
export type ReaderAnswer = ReaderSaid | { kind: 'gone' | 'away'; why: string }

export interface ReaderCall {
  /** Of the reading, and new for each browser. */
  id: string
  /** What the pages are told that their reader speaks. */
  language: string | null
  /** What the browser says of itself, behind its own name. */
  agent: string
  /** So long it is kept when nobody asks it for anything. */
  keepSeconds: number
}
/** `seconds`: so long it lives at the most. */
export type ReaderOpened = { kind: 'open'; startMs: number; seconds: number } | { kind: 'refused'; code: BoxRefusal; message: string }

/** The service of the boxes, as far as it keeps such browsers. */
export interface PageReaders {
  /**
   * - Repeat: the same browser.
   * - Restart: whoever goes on opens one with a new number. The one of before ends by itself after `keepSeconds`.
   * - Cancel: the promise rejects. One that had begun ends by itself.
   */
  open(call: ReaderCall, signal?: AbortSignal): Promise<ReaderOpened>
  /**
   * One thing for one page. Several pages can be open, and several of these can be on their way at the same time.
   *
   * - Repeat: what a page has wanted is told once. After an answer that got lost the page is begun again under another name.
   * - Restart: as a repeat.
   * - Cancel: the promise rejects, and the page goes on in the box until somebody ends it.
   */
  ask(id: string, page: string, ask: ReaderAsk, signal?: AbortSignal): Promise<ReaderAnswer>
  /**
   * - Repeat: nothing happens.
   * - Restart: it is ended again, or ends by itself.
   * - Cancel: it cannot be cancelled.
   */
  close(id: string): Promise<void>
}
