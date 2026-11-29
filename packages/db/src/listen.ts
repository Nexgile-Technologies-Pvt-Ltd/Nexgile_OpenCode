/**
 * LISTEN through one dedicated connection per process, using the `postgres` package (porsager): Bun's `SQL` has
 * `listen` only from Bun 1.4.0, and the CI pin is 1.3.10. The package reconnects on its own and subscribes again;
 * `onListen` runs after each subscription so the caller re-reads what it may have missed. When the pin reaches
 * Bun 1.4.0, this file switches to `sql.listen` and the dependency goes, with no change to `Db`.
 */
import postgres from 'postgres'

export interface Listener {
  listen(channel: string, onPayload: (payload: string) => void, onListen?: () => void): Promise<{ unlisten(): Promise<void> }>
  close(): Promise<void>
}

export function createListener(url: string): Listener {
  let client: ReturnType<typeof postgres> | null = null
  const get = () => {
    client ??= postgres(url, { max: 1, idle_timeout: 0, connect_timeout: 5, onnotice: () => {}, prepare: false })
    return client
  }
  return {
    async listen(channel, onPayload, onListen) {
      const sub = await get().listen(channel, (payload) => onPayload(payload), () => onListen?.())
      return { unlisten: () => sub.unlisten() }
    },
    async close() {
      if (client) await client.end({ timeout: 2 })
      client = null
    },
  }
}
