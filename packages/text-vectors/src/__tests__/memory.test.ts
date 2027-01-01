/** The memory of a process, as /proc says it on Linux and `ps` on a Mac. What is free: platform-api's embedder.test.ts. */
import { expect, test } from 'bun:test'
import { residentBytes, residentBytesOfPs } from '../memory.ts'

const MB = 1024 * 1024

test.skipIf(process.platform === 'win32')('of a process that runs, and null for one that is gone', async () => {
  const child = Bun.spawn([process.execPath, '-e', 'const held = Buffer.alloc(150 * 1024 * 1024, 1); console.log(held.length); setInterval(() => held[0], 1000)'], { stdout: 'pipe' })
  try {
    await child.stdout.getReader().read()
    for (const bytesOf of [residentBytes, residentBytesOfPs]) {
      const bytes = await bytesOf(child.pid)
      expect(bytes).toBeGreaterThan(150 * MB)
      expect(bytes).toBeLessThan(1000 * MB)
    }
  } finally {
    child.kill('SIGKILL')
    await child.exited
  }
  for (const bytesOf of [residentBytes, residentBytesOfPs]) expect(await bytesOf(child.pid)).toBeNull()
})
