/**
 * The first draft of a spec's document, asked for in the project's chat: the words that **Get started** (HLP-1) and the card of a page nobody
 * wrote yet (PGE-2) put into the agent's box. Nothing is sent: the person reads them, changes them and presses **Ask**.
 */
import type { SpecDocKind } from '@nexgile/spec-model/types'

/** With `title`: the spec's. */
export const FIRST_DRAFT_REQUESTS = {
  requirements: 'specs.firstSteps.ask.requirement',
  bugfix: 'specs.firstSteps.ask.bugfix',
  design: 'specs.firstSteps.ask.design',
  tasks: 'specs.firstSteps.ask.workItems',
} as const satisfies Record<SpecDocKind, string>
