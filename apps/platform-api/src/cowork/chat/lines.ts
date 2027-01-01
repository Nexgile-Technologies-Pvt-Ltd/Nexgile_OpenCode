/**
 * Lines to chat programs that cannot reach us (DOR-5): some companies allow no address outside, so the platform opens the line itself, and what happens there
 * comes over it. Every copy of platform-api with background jobs holds one for each such program: the chat program gives each event to one of them, and when a
 * copy is stopped, the others go on without a pause. An event is kept once by its key, whichever way it came.
 */
import type { Channel } from '@nexgile/agent-runtime/chat'
import { channelOf, type ChatEnv } from './env.ts'
import { takeRead } from './hear.ts'
import { checkNow } from './health.ts'
import { type ProgramRow, readProgram } from './store.ts'

/** So often it is looked whether a program came, went, or has another login. */
const LOOK_MS = 15_000
const MOST = 1_000

interface Line {
  channel: Channel
  end(): Promise<void>
}

async function programsWithLine(env: ChatEnv): Promise<Array<{ orgId: string; programId: string }>> {
  const all = await env.db.system(
    'cowork_chat.due',
    (tx) => tx.named('cowork_chat.lines')<{ orgId: string; programId: string }>`
      select p.org_id as "orgId", p.id as "programId" from cowork_chat_programs p join organizations o on o.id = p.org_id
      where p.settings->>'way' = 'line' and o.deleted_at is null and o.suspended_at is null and o.key_locked_at is null and p.credential_encrypted is not null order by p.created_at limit ${MOST}`,
    { name: 'cowork_chat.lines' },
  )
  return all.filter(({ orgId }) => env.enabled(orgId))
}

function begin(env: ChatEnv, program: ProgramRow, channel: Channel): Line {
  const { id, orgId } = program
  const ends = new AbortController()
  const over = channel.listen!(
    {
      async take(read) {
        // whoever took it out, paused it or gave it another login meanwhile
        const now = await env.db.withOrg(orgId, (tx) => readProgram(tx, id), { name: 'cowork_chat.program' })
        return now && env.enabled(orgId) ? takeRead(env, orgId, now, read) : null
      },
      changed() {
        checkNow(env, orgId, id).catch((error: unknown) => env.logger.warn('Nobody wrote down how a line stands', { event: 'cowork_chat.line_not_noted', program_id: id, reason: error instanceof Error ? error.name : 'unknown' }))
      },
    },
    ends.signal,
  )
  return {
    channel,
    async end() {
      ends.abort()
      await over
    },
  }
}

/** Holds the lines until it is stopped. */
export function holdLines(env: ChatEnv, everyMs = LOOK_MS): { look(): Promise<void>; stop(): Promise<void> } {
  const lines = new Map<string, Line>()
  let isOver = false
  const look = async (): Promise<void> => {
    const wanted = await programsWithLine(env)
    for (const [id, line] of lines) {
      if (wanted.some((one) => one.programId === id)) continue
      lines.delete(id)
      void line.end()
    }
    for (const { orgId, programId } of wanted) {
      const found = await env.db.withOrg(orgId, async (tx) => {
        const program = await readProgram(tx, programId)
        return program && { program, channel: await channelOf(env, tx, program) }
      }, { name: 'cowork_chat.program' })
      const before = lines.get(programId)
      if (isOver || !found?.channel?.listen || before?.channel === found.channel) continue
      // with another login, the new line stands before the old one goes
      lines.set(programId, begin(env, found.program, found.channel))
      void before?.end()
    }
  }
  let running: Promise<void> | null = null
  const again = (): Promise<void> =>
    (running ??= look()
      .catch((error: unknown) => env.logger.warn('Nobody looked for lines to chat programs', { event: 'cowork_chat.lines_not_seen', reason: error instanceof Error ? error.name : 'unknown' }))
      .finally(() => (running = null)))
  const timer = setInterval(again, everyMs)
  timer.unref()
  void again()
  return {
    look: again,
    async stop() {
      isOver = true
      clearInterval(timer)
      await running
      await Promise.all([...lines.values()].map((line) => line.end()))
      lines.clear()
    },
  }
}
