/**
 * The process that reads one package: its archive comes over the standard input, the digest that its files must have as an argument, and
 * what they say goes to the standard output as JSON. `read-archive.ts` starts it and ends it when it takes too long or too much memory.
 */
import { readReleaseFiles } from '@nexgile/agent-spec/release'

const [digest = null] = process.argv.slice(2)
await Bun.write(Bun.stdout, JSON.stringify(await readReleaseFiles(new Uint8Array(await Bun.stdin.arrayBuffer()), digest)))
