/**
 * The same thing, but each call goes through `around`: a test lets it fail, wait, or stop there. The functions of the platform's database cannot be replaced on the object itself, and a `Proxy` of it throws at
 * every call, which a test that expects failures does not notice. So this is another object that only looks them up.
 */
export function through<T extends object>(what: T, around: (call: () => Promise<unknown>, name: string) => Promise<unknown>, except: readonly (keyof T)[] = []): T {
  return new Proxy({} as T, {
    get(_, name) {
      const value: unknown = Reflect.get(what, name)
      if (typeof value !== 'function') return value
      if (except.includes(name as keyof T)) return value.bind(what)
      return (...args: unknown[]) => around(async () => value.apply(what, args), String(name))
    },
  })
}
