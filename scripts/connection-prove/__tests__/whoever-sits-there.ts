/** Answers what the command asks, for a system whose copy takes a key. */
import { APPS } from '@nexgile/agent-connectors/all'
import { ROUNDS } from '@nexgile/agent-connectors/proof/rounds'
import type { Apps } from '../../../infra/dev/fake-apps.ts'
import { COPIES } from '../../../infra/dev/connection-copies/accounts.ts'
import type { Running } from './program.ts'

/** Until the check begins, or the program ends. `name`: what to say as the name of the account, in place of the right one. */
export async function answers(running: Running, copy: string, apps: Apps, { name, lasts = true }: { name?: string; lasts?: boolean } = {}): Promise<void> {
  const { system = copy, fields = {}, given = {}, token, finds, before, secret } = COPIES[copy]!
  await before?.(apps)
  const [app, round] = [APPS[system]!, await ROUNDS[system]!()]
  const known = { ...given, ...(await finds?.(apps)) }
  const key = (await token?.(apps)) ?? secret
  const said = [
    ...Object.entries(app.settings ?? {}).map(([field, { title }]) => [title.en, fields[field] ?? ''] as const),
    ...Object.entries(round.asks ?? {}).map(([one, { title }]) => [title.en, known[one] ?? ''] as const),
  ]
  let answered = 0
  let isOver = false
  void running.ended.finally(() => { isOver = true })
  while (!isOver) {
    const screen = running.read()
    if (screen.includes('It begins, as ')) return
    const question = screen.slice(answered).split('\n').at(-1)!
    // every question ends so, and waits
    if (!/(?::|\[y\/N\]|\?) $/.test(question)) {
      await Bun.sleep(5)
      continue
    }
    answered = screen.length
    if (question.includes('type its name')) running.type(name ?? /is "(.*)"\.\n/.exec(screen)![1]!)
    else if (question.includes('not shown')) running.type(key)
    else if (question.includes('[y/N]')) running.type(lasts ? 'y' : 'n')
    else {
      const found = said.find(([title]) => question.startsWith(title))
      if (!found) throw new Error(`Nobody knows what to say to this: ${question}`)
      running.type(found[1])
    }
  }
}
