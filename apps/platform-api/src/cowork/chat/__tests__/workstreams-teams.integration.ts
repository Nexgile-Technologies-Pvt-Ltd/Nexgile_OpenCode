/**
 * AUT-8 (#2355): a workstream that lives in a channel, with the made-up Microsoft Teams and the real part of its workspace.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { setDefaultTimeout } from 'bun:test'
import { chatWorkstreamsSuite } from '../../../../test/helpers/chat-workstreams-suite.ts'
import { teamsChat } from '../../../../test/helpers/teams-chat.ts'

setDefaultTimeout(60_000)
chatWorkstreamsSuite('wsteams', teamsChat)
