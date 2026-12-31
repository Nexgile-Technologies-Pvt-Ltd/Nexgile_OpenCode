import { expect, it } from 'bun:test'
import { AGENT_JOB_CHECKOUT_FOLDER } from '@nexgile/server-core/services/code-index'
import { CODE_RELEASES_FOLDER } from '@nexgile/shared/protocol'
import { CODE_GRAPH_FOLDER } from '../code-graph.ts'
import { CODE_INDEX_FOLDER } from '../code-index.ts'
import { WORKSPACE_OWN_FOLDERS } from '../own-folders.ts'

it('names each folder that a part of the runner makes there', () => {
  expect([...WORKSPACE_OWN_FOLDERS].sort()).toEqual([AGENT_JOB_CHECKOUT_FOLDER, CODE_GRAPH_FOLDER, CODE_INDEX_FOLDER, CODE_RELEASES_FOLDER].sort())
})
