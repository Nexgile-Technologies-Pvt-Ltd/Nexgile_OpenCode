/** Connections to the database. It takes 100 in all, for every service together. */
import settings from '../../config/checkout.json' with { type: 'json' }

export function makePool(connect, size = settings.connections) {
  const free = []
  const waiting = []
  let open = 0
  async function take() {
    if (free.length > 0) return free.pop()
    if (open < size) {
      open++
      return connect()
    }
    return new Promise((resolve) => waiting.push(resolve))
  }
  function give(connection) {
    const next = waiting.shift()
    if (next) next(connection)
    else free.push(connection)
  }
  return {
    open: () => open,
    async query(sql, values) {
      const connection = await take()
      try {
        return await connection.query(sql, values)
      } finally {
        give(connection)
      }
    },
  }
}
