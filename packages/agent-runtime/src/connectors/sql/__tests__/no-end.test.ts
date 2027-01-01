/** Another program at the address of a database, which sends and never stops: it is told at once, and takes neither the time nor the memory of the Runtime. */
import { expect, test } from 'bun:test'
import { join } from 'node:path'

const WORDS = /^(What answers at this address does not speak as this database does\. Look at the host and the port of the connection\.|The database could not be reached \(ESOCKET\)\.)$/

test.each(['postgresql', 'mysql', 'sqlserver', 'mongodb'])('%s: a server that sends zeros, ones or spaces without an end', async (system) => {
  for (const byte of [0, 1, 32]) {
    const child = Bun.spawn([process.execPath, join(import.meta.dir, 'no-end.ts'), system, String(byte)], { stdout: 'pipe', stderr: 'pipe', timeout: 30_000, killSignal: 'SIGKILL' })
    const [out, err] = [await new Response(child.stdout).text(), await new Response(child.stderr).text()]
    expect(err).toBe('')
    const said = JSON.parse(out) as { code: string; message: string; ms: number; grewMb: number }
    // the first bytes can also be a word of SQL Server by chance, which says that it wants an encrypted line
    if (said.code !== 'not_encrypted') expect(said).toMatchObject({ code: 'not_reachable', message: expect.stringMatching(WORDS) })
    expect(said.ms).toBeLessThan(4_000)
    // 400 MB came or would have come. All of them lay in the memory, and for MongoDB the program stood still at the zeros
    expect(said.grewMb).toBeLessThan(300)
  }
}, 120_000)
