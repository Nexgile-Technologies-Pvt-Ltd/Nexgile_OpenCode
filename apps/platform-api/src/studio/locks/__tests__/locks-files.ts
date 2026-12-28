/** Files of the projects that the tests of ORG-4 lock: two beside the workflow of access-world.ts, one of them in a folder of its own. */
import type { StudioFileInput } from '@nexgile/platform-client'

export const PAY: StudioFileInput = { path: 'agents/payer.yaml', content: '# Pays a bill\nid: payer\n' }
export const LEDGER_AT = 'ontology/rules/'
export const LEDGER: StudioFileInput = { path: `${LEDGER_AT}ledger.yaml`, content: '# The books\nid: ledger\n' }
