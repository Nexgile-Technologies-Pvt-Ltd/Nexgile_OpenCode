/** BIG-2 test data: pages as the platform lists them, and the text of one. The shop is made up. */
import type { PageToTake } from '@nexgile/platform-client'

export const ANSWER = '00000000-0000-4000-8000-0000000000a1'
export const CHAT = '00000000-0000-4000-8000-0000000000c1'

export const page = (over: Partial<PageToTake> = {}): PageToTake => ({
  chatId: CHAT,
  messageId: ANSWER,
  proposalId: 'p1',
  documentType: 'feature',
  title: 'Cancel an order',
  summary: 'A customer cancels an order',
  change: null,
  under: null,
  state: 'waits',
  of: null,
  created: null,
  suggestionIds: [],
  requirements: 2,
  criteria: 3,
  sources: 0,
  code: 0,
  checking: 0,
  isLookedAt: false,
  flag: null,
  flags: 0,
  sent: null,
  oneByOne: false,
  ...over,
})

export const FIRST = '### REQ-CAN-001: Cancel an order\n\n#### Acceptance Criteria\n\n1. WHEN a customer presses Cancel THE SYSTEM SHALL cancel the order.\n2. IF the order is shipped THEN THE SYSTEM SHALL refuse.'
export const SECOND = '### REQ-CAN-002: Give the money back\n\n#### Acceptance Criteria\n\n1. WHEN an order is cancelled THE SYSTEM SHALL return the money.'
export const text = (...requirements: string[]) => `# Cancel an order\n\n## Overview\n\nA customer cancels an order.\n\n## Requirements\n\n${requirements.join('\n\n')}\n\n## Out of scope\n\n- Returns\n`
