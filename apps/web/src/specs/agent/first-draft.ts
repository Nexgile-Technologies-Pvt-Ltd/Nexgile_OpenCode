/**
 * The first draft of a spec's document, asked for in the project's chat: the words of **Get started** (HLP-1), which puts them into the
 * agent's box for the person to add to, and of the card of a page that nobody wrote yet (PGE-2), which sends them at once.
 */
import type { SpecDocKind } from '@nexgile/spec-model/types'

/** With `title`: the spec's. */
export const FIRST_DRAFT_REQUESTS = {
  requirements: 'specs.firstSteps.ask.requirement',
  bugfix: 'specs.firstSteps.ask.bugfix',
  design: 'specs.firstSteps.ask.design',
  tasks: 'specs.firstSteps.ask.workItems',
} as const satisfies Record<SpecDocKind, string>
