/**
 * The local images a compiled canvas names, read into data URLs through the platform, for the
 * artifact viewers (a ```slides / ```design block loads its own in `useCanvasDocument`). Until they
 * are in, and for a path that cannot be read, the frame draws its "image not found" placeholder.
 */

import * as React from 'react'
import { usePlatform } from '../../context/PlatformContext'
import { collectImageSources, type CompiledCanvas } from './canvas-spec'

const NONE: ReadonlyMap<string, string> = new Map()

export function useCanvasImages(canvas: CompiledCanvas | undefined): ReadonlyMap<string, string> {
  const { onReadFileDataUrl } = usePlatform()
  const sources = React.useMemo(() => (canvas ? collectImageSources(canvas) : []), [canvas])
  const key = sources.join('\n')
  const [images, setImages] = React.useState<ReadonlyMap<string, string>>(NONE)

  React.useEffect(() => {
    if (!key || !onReadFileDataUrl) {
      setImages(NONE)
      return
    }
    let cancelled = false
    void Promise.all(
      key.split('\n').map(async src => {
        try {
          return [src, await onReadFileDataUrl(src)] as const
        } catch {
          return null
        }
      }),
    ).then(entries => {
      if (!cancelled) setImages(new Map(entries.filter((e): e is readonly [string, string] => e !== null)))
    })
    return () => { cancelled = true }
  }, [key, onReadFileDataUrl])

  return images
}
