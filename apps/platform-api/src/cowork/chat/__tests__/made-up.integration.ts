/** What must hold for every chat program (DOR-4), with a made-up one. Run by `bun run test:platform` with TEST_DATABASE_URL. */
import { setDefaultTimeout } from 'bun:test'
import { madeUpChat } from '../../../../test/helpers/chat-world.ts'
import { chatProgramSuite } from '../../../../test/helpers/chat-program-suite.ts'

setDefaultTimeout(60_000)
chatProgramSuite('chat', madeUpChat)
