/** Writes the portable form of one index (code-packs.ts): the request on stdin, one JSON answer on stdout. Its errors name no file. */
import { writeFileSync } from 'node:fs'
import { INDEX_FORMAT_VERSION } from '@nexgile/shared/codebase-index'
import { PortableSourceError, writePortableIndex } from '@nexgile/shared/codebase-index/portable'
import type { WriteIndexAnswer, WriteIndexRequest } from './code-packs.ts'

// When the machine runs out of memory, Linux ends this process before the agent's
if (process.platform === 'linux') try { writeFileSync('/proc/self/oom_score_adj', '1000') } catch { /* no /proc */ }

async function work(): Promise<WriteIndexAnswer> {
  try {
    const request = (await Bun.stdin.json()) as WriteIndexRequest
    const head = await writePortableIndex(request)
    return { ok: true, files: head.files, total: head.total, version: INDEX_FORMAT_VERSION }
  } catch (error) {
    const isFull = ['ENOSPC', 'EDQUOT'].includes(String((error as NodeJS.ErrnoException).code))
    return { ok: false, code: isFull ? 'low_disk' : 'index_failed', detail: error instanceof PortableSourceError ? error.reason : error instanceof Error ? error.name : 'error' }
  }
}

process.stdout.write(JSON.stringify(await work()))
