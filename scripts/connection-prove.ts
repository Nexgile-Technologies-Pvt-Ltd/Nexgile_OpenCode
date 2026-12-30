/** `bun run connection:prove <system>`: checks a ready connection with a real account that is there for tests (RDY-3, docs/agents/check-a-connection.md). */
import { main } from './connection-prove/command.ts'

process.exit(await main(process.argv.slice(2)))
