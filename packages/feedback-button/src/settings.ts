/**
 * What a customer can say about the button, as attributes of `<nexgile-feedback>` or as the argument of `NexgileFeedback()`
 * (docs/specs/feedback.md#the-feedback-button). All are texts, `words` apart.
 */
import type { Language } from './language.ts'
import type { Words } from './words.ts'

/** The attributes, in the order of the guide. */
export const SETTINGS = ['form', 'label', 'heading', 'language', 'color', 'theme', 'position', 'button', 'version', 'person', 'private', 'picture', 'link', 'test', 'server'] as const
export type Setting = (typeof SETTINGS)[number]

export interface FeedbackSettings extends Partial<Record<Setting, string>> {
  /** The sender's public key, `nfb_…`. */
  form: string
  /** Other words for the window, for the keys of `Words`. */
  words?: Partial<Words>
}

/** What `NexgileFeedback()` gives back, and what the element can do. */
export interface FeedbackButton {
  open(): void
  close(): void
  remove(): void
}

/** One error of the page, as the browser said it. It is cleaned when the window opens (`errors.ts`). */
export interface RawError {
  message: string
  place: string
}

/** What the first file hands to the second one. */
export interface WindowEnv {
  /** A setting as it is now; empty when it is not set. */
  setting(name: Setting): string
  /** The language's words with the customer's own. */
  words(): Partial<Words>
  language(): Language
  /** Our address, `https://app.example`. */
  server(): string
  /** The address of the first file: asked to tell "no connection" from "not taken". */
  script: string
  nonce: string
  errors: readonly RawError[]
  /** The button gives way to the window, and is no part of a picture. It can still take the focus back. */
  hide(hidden: boolean): void
  /** A message did not arrive after its window was closed: the button says so, until the window is open again. */
  unsent(): void
}

export interface FeedbackWindow {
  show(): void
  close(): void
}
