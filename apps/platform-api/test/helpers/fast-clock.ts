/** A clock that several programs share and that runs `rate` times as fast as the real one: `from` is the moment (ms) at which both were the same. */
export const fastClock = ({ from, rate }: { from: number; rate: number }) => (): number => Math.round(from + (Date.now() - from) * rate)
