/**
 * One reading at a time, for a store that several parts of a page share.
 *
 * `share`: the answer that is on its way will do, as for a part of the page that opens now. `anew`: something changed a moment ago. An
 * answer that is on its way can be from before that, so it is asked once more after it, and whoever asks meanwhile shares that next one.
 */
export interface OneReading<T> {
  share(): Promise<T>
  anew(): Promise<T>
}

export function oneReading<T>(read: () => Promise<T>): OneReading<T> {
  let running: Promise<T> | null = null
  let next: Promise<T> | null = null
  const share = (): Promise<T> => {
    if (running) return running
    const mine = read().finally(() => {
      if (running === mine) running = null
    })
    running = mine
    return mine
  }
  const done = () => undefined
  return {
    share,
    anew() {
      if (!running) return share()
      next ??= running.then(done, done).then(() => {
        next = null
        return share()
      })
      return next
    },
  }
}
