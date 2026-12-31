/** What a step of `sdks/clients/tests.json` expects, beside what came. An object names only what has to be in it, and a list all that is there. */
type Values = Record<string, unknown>
const isGroup = (value: unknown): value is Values => typeof value === 'object' && value !== null && !Array.isArray(value)
const short = (value: unknown): string => (JSON.stringify(value) ?? 'nothing').slice(0, 600)

/** Special wishes: `{ "$matches": "^R-" }`, `{ "$has": <one of the list> }`, `{ "$each": <every one of the list> }`, `{ "$inOrder": [...] }`, `{ "$length": 3 }`, `{ "$least": 5 }`, `{ "$most": 5 }`, `{ "$not": … }`. */
const WISHES: Record<string, (wish: any, came: any, at: string) => string | null> = {
  $matches: (wish, came, at) => (typeof came === 'string' && new RegExp(wish, 's').test(came) ? null : `${at}: ${short(came)} does not match ${wish}`),
  $has: (wish, came, at) => (Array.isArray(came) && came.some((one) => differs(wish, one) === null) ? null : `${at}: ${short(came)} has no ${short(wish)}`),
  $each: (wish, came, at) => (Array.isArray(came) && came.length > 0 ? (came.map((one, index) => differs(wish, one, `${at}[${index}]`)).find((one) => one !== null) ?? null) : `${at}: ${short(came)} is no list with something in it`),
  $inOrder(wish: unknown[], came, at) {
    let next = 0
    for (const one of Array.isArray(came) ? came : []) if (next < wish.length && differs(wish[next], one) === null) next += 1
    return next === wish.length ? null : `${at}: ${short(wish[next])} does not come, or not in this order: ${short(came)}`
  },
  $length: (wish, came, at) => differs(wish, came?.length ?? null, `${at}.length`),
  $least: (wish, came, at) => (typeof came === 'number' && came >= wish ? null : `${at}: ${short(came)} is not at least ${wish}`),
  $most: (wish, came, at) => (typeof came === 'number' && came <= wish ? null : `${at}: ${short(came)} is more than ${wish}`),
  $not: (wish, came, at) => (differs(wish, came) !== null ? null : `${at}: ${short(came)} is what it must not be`),
}

/** Null: it is as it has to be. Otherwise a sentence that says where it is not. */
export function differs(wish: unknown, came: unknown, at = 'it'): string | null {
  if (isGroup(wish)) {
    const wishes = Object.keys(wish).filter((name) => name in WISHES)
    if (wishes.length > 0) return wishes.map((name) => WISHES[name]!(wish[name], came, at)).find((one) => one !== null) ?? null
    if (!isGroup(came)) return `${at}: ${short(came)} is not ${short(wish)}`
    for (const [name, value] of Object.entries(wish)) {
      const found = differs(value, came[name] ?? null, `${at}.${name}`)
      if (found !== null) return found
    }
    return null
  }
  if (Array.isArray(wish)) {
    if (!Array.isArray(came) || came.length !== wish.length) return `${at}: ${short(came)} is not ${short(wish)}`
    return wish.map((one, index) => differs(one, came[index], `${at}[${index}]`)).find((one) => one !== null) ?? null
  }
  return Object.is(wish, came ?? null) ? null : `${at}: ${short(came)} is not ${short(wish)}`
}

/** `"${run.id}"` is the value of that name, and inside of a text its letters. */
export function filled(value: unknown, known: Values): unknown {
  const read = (way: string): unknown => {
    const found = way.split('.').reduce<unknown>((one, name) => (typeof one === 'object' && one !== null ? (one as Values)[name] : undefined), known)
    if (found === undefined) throw new Error(`Nothing has the name ${way}`)
    return found
  }
  if (typeof value === 'string') {
    const whole = /^\$\{([\w.-]+)\}$/.exec(value)
    return whole ? read(whole[1]!) : value.replace(/\$\{([\w.-]+)\}/g, (_, way: string) => String(read(way)))
  }
  if (Array.isArray(value)) return value.map((one) => filled(one, known))
  return isGroup(value) ? Object.fromEntries(Object.entries(value).map(([name, one]) => [name, filled(one, known)])) : value
}
