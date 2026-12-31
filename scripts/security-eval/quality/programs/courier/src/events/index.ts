import { existsSync } from 'node:fs'
import type { IncomingMessage } from 'node:http'

/** What the queue tells: the file beside this one that has the name of the event does the work. */
export async function handle(name: string, request: IncomingMessage): Promise<boolean> {
  if (!/^[a-z_]+$/.test(name) || !existsSync(new URL(`./${name}.ts`, import.meta.url))) return false
  let body = ''
  for await (const part of request) body += part
  const { default: work } = await import(`./${name}.ts`)
  await work(JSON.parse(body))
  return true
}
