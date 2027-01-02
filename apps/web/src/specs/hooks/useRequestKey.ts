import { useRef } from 'react'
import { createIdempotencyKey } from '@nexgile/platform-client'

/**
 * The key of a request that makes something, given what is sent (or the fields it is made from). The same again keeps its key,
 * so that one that got through although its answer was lost is not done twice. Other words get a new key: with the old one the
 * server would refuse them, however often the person tries.
 */
export function useRequestKey(): (said: unknown) => string {
  const last = useRef<{ said: string; key: string } | null>(null)
  return (what) => {
    const said = JSON.stringify(what)
    if (last.current?.said !== said) last.current = { said, key: createIdempotencyKey() }
    return last.current.key
  }
}
