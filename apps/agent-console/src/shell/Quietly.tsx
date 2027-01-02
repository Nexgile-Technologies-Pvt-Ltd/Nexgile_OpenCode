/** Something beside a frame whose code comes after the page: until then nothing stands there, and nothing is missing without it. */
import { useEffect, useState, type ComponentType } from 'react'
import { PageGuard } from './OpenPage.tsx'

const loaded = new Map<unknown, ComponentType<never>>()

/** `load`: the same function each time. */
export function Quietly<Props extends object>({ load, isOn = true, ...rest }: Props & { load(): Promise<ComponentType<Props>>; /** Until then its code is not asked for. */ isOn?: boolean }) {
  const [Part, setPart] = useState<ComponentType<Props> | undefined>(() => loaded.get(load) as ComponentType<Props> | undefined)
  useEffect(() => {
    if (!isOn || Part) return
    let isGone = false
    load().then((part) => {
      loaded.set(load, part as ComponentType<never>)
      if (!isGone) setPart(() => part)
    }, () => {})
    return () => void (isGone = true)
  }, [load, isOn, Part])
  return isOn && Part && (
    <PageGuard isQuiet>
      <Part {...(rest as unknown as Props)} />
    </PageGuard>
  )
}
