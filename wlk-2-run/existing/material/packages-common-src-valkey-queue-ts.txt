import { RedisClient } from 'bun'
import { LISTENERS } from './events.ts'
import { checkListener, type Queue } from './queue.ts'

const WAIT_SECONDS = 5

/**
 * One list for each topic and listener. A message is taken from the list only after it was worked on: a service that ends
 * in the middle finds it again when it starts, so each piece of work has to stand being done twice.
 */
export function valkeyQueue(url: string): Queue {
  const sender = new RedisClient(url)
  return {
    async send(topic, event) {
      for (const listener of LISTENERS[topic]) await sender.send('LPUSH', [`${topic}:${listener}`, JSON.stringify(event)])
    },
    listen(topic, listener, work) {
      checkListener(topic, listener)
      const list = `${topic}:${listener}`
      const doing = `${list}:doing`
      const reader = new RedisClient(url)
      const run = async (): Promise<void> => {
        for (let left = await reader.send('LINDEX', [doing, '-1']); left; left = await reader.send('LINDEX', [doing, '-1'])) await one(left)
        for (;;) {
          const message = await reader.send('BLMOVE', [list, doing, 'RIGHT', 'LEFT', String(WAIT_SECONDS)])
          if (message) await one(message)
        }
      }
      const one = async (message: string): Promise<void> => {
        for (let wait = 1_000; ; wait = Math.min(wait * 2, 60_000)) {
          try {
            await work(JSON.parse(message))
            await reader.send('LREM', [doing, '1', message])
            return
          } catch (error) {
            console.error(`${list}: trying again in ${wait / 1_000} s`, error)
            await Bun.sleep(wait)
          }
        }
      }
      void run()
    },
  }
}
