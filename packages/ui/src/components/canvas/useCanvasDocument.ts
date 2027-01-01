/**
 * Loads a ```slides / ```design block: parses the inline spec (or the JSON file named by `src`),
 * compiles it, and resolves local image paths into data URLs through the platform.
 */

import * as React from 'react'
import { usePlatform } from '../../context/PlatformContext'
import {
  CanvasSpecError,
  collectImageSources,
  compileCanvasSpec,
  isCanvasSourceRef,
  parseCanvasBlock,
  type CanvasKind,
  type CompiledCanvas,
} from './canvas-spec'
import { useTranslation } from 'react-i18next'

export type CanvasDocumentState =
  | { status: 'loading' }
  | { status: 'ready'; canvas: CompiledCanvas; images: ReadonlyMap<string, string> }
  /** `invalidJson`: the block is not JSON at all (still streaming, or not a spec) — show it as code */
  | { status: 'error'; message: string; invalidJson: boolean }

const EMPTY_IMAGES: ReadonlyMap<string, string> = new Map()

export function useCanvasDocument(code: string, kind: CanvasKind): CanvasDocumentState {
  const { t } = useTranslation()
  const { onReadFile, onReadFileDataUrl } = usePlatform()

  // Inline specs compile synchronously so the first render already shows the canvas.
  const inline = React.useMemo(() => {
    try {
      return { result: parseCanvasBlock(code, kind) }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return { error: message, invalidJson: error instanceof CanvasSpecError && message.startsWith('invalid JSON') }
    }
  }, [code, kind])

  const [state, setState] = React.useState<CanvasDocumentState>(() => {
    if (inline.result && !isCanvasSourceRef(inline.result)) return { status: 'ready', canvas: inline.result, images: EMPTY_IMAGES }
    if (!inline.result) return { status: 'error', message: inline.error ?? t('canvas.deck.invalidSpec'), invalidJson: inline.invalidJson ?? false }
    return { status: 'loading' }
  })

  React.useEffect(() => {
    let cancelled = false
    const finish = (next: CanvasDocumentState) => { if (!cancelled) setState(next) }

    if (!inline.result) {
      finish({ status: 'error', message: inline.error ?? t('canvas.deck.invalidSpec'), invalidJson: inline.invalidJson ?? false })
      return () => { cancelled = true }
    }

    const load = async () => {
      let canvas: CompiledCanvas
      const parsed = inline.result!
      if (isCanvasSourceRef(parsed)) {
        if (!onReadFile) throw new CanvasSpecError(`cannot read ${parsed.src} here`)
        const text = await onReadFile(parsed.src)
        let raw: unknown
        try {
          raw = JSON.parse(text)
        } catch (error) {
          throw new CanvasSpecError(`${parsed.src} is not valid JSON (${error instanceof Error ? error.message : 'parse error'})`)
        }
        canvas = compileCanvasSpec(raw, kind, parsed.title)
      } else {
        canvas = parsed
      }

      const sources = collectImageSources(canvas)
      if (sources.length === 0 || !onReadFileDataUrl) {
        finish({ status: 'ready', canvas, images: EMPTY_IMAGES })
        return
      }
      // Show the canvas right away with placeholders, then again once the images are in.
      finish({ status: 'ready', canvas, images: EMPTY_IMAGES })
      const entries = await Promise.all(
        sources.map(async src => {
          try {
            return [src, await onReadFileDataUrl(src)] as const
          } catch {
            return null
          }
        }),
      )
      finish({ status: 'ready', canvas, images: new Map(entries.filter((e): e is readonly [string, string] => e !== null)) })
    }

    load().catch(error => finish({ status: 'error', message: error instanceof Error ? error.message : String(error), invalidJson: false }))
    return () => { cancelled = true }
  }, [inline, kind, onReadFile, onReadFileDataUrl])

  return state
}
