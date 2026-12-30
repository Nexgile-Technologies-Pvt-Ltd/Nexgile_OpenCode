/**
 * "On from the start" (RDY-2, docs/agents/new-parts.md#on-from-the-start): what an organisation begins with is written down in the transaction that makes it,
 * from the one list of the order (`GROUP_FROM_START` of `@nexgile/agent-spec/parts`). An organisation that exists keeps what it has, whatever that list says
 * later, and an Owner or an Admin turns each of them off like any other part.
 */
import { groupsFromStart } from '@nexgile/agent-spec/parts'
import type { StudioGapsGroup } from '@nexgile/platform-client'
import { registerOnOrgCreated } from '../../modules/orgs/hooks.ts'
import { writeFromStart } from './store.ts'

/** Returns a function that removes it again (tests, shutdown). */
export const registerPartsFromStart = (parts: () => readonly StudioGapsGroup[] = groupsFromStart): (() => void) => registerOnOrgCreated('studio.parts.from_start', (tx) => writeFromStart(tx, parts()))
