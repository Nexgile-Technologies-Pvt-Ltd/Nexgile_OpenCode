/**
 * The viewer for 3D models (SHW-8): a glTF, GLB, STL or OBJ file that is turned, moved and zoomed with the mouse, one or two fingers or the keyboard, with its
 * size, the number of its triangles, and a picture of it for the chat. The code that draws comes with this file, when a model is opened for the first time.
 */
import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Box, Grid3x3, ImagePlus, Maximize2, Rotate3d, SquareArrowDown, ZoomIn } from 'lucide-react'
import { toast } from 'sonner'
import { Tooltip, TooltipContent, TooltipTrigger, PreviewOverlay, Spinner, useLoadErrorBanner, usePlatform } from '@nexgile/ui'
import { ModelError, type ModelProblem } from '@nexgile/shared/model-3d'
import { fileTooLargeOf, type FileTooLargeDetail } from '@nexgile/shared/protocol'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { loadModel, type ShownModel } from './load'
import { createModelScene, type ModelScene } from './scene'
import { FIRST_VIEW, fitted, FROM_ABOVE, moved, pinched, type Point, turned, type View, viewByKey, zoomed } from './view'

export interface ModelPreviewOverlayProps {
  filePath: string
  onClose: () => void
  /** The bytes of a file of the workspace or of this computer. */
  readFile: (path: string) => Promise<Uint8Array>
  /** Whether a chat is open that a picture can go to. */
  hasChat: boolean
  theme?: 'light' | 'dark'
}

const PROBLEMS: Record<Exclude<ModelProblem, 'too_large'> | 'no_graphics', string> = {
  broken: 'preview.model.problem.broken',
  empty: 'preview.model.problem.empty',
  compressed: 'preview.model.problem.compressed',
  too_many: 'preview.model.problem.tooMany',
  missing_file: 'preview.model.problem.missingFile',
  version: 'preview.model.problem.version',
  no_graphics: 'preview.model.problem.noGraphics',
  other: 'preview.model.problem.broken',
}

type Loaded = { state: 'loading' } | { state: 'ready'; model: ShownModel } | { state: 'failed'; problem: keyof typeof PROBLEMS | null; words: string; tooLarge: FileTooLargeDetail | null }

/** A file that a model names, by its path from the folder of the model. */
function pathBeside(filePath: string, name: string): string {
  const slash = Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\'))
  return `${filePath.slice(0, slash + 1)}${name}`
}
/** Of the folder of the model and nothing above it. */
const isBeside = (name: string): boolean => !name.split(/[\\/]/).includes('..')

function useModel(filePath: string, readFile: ModelPreviewOverlayProps['readFile']): Loaded {
  const [loaded, setLoaded] = React.useState<Loaded>({ state: 'loading' })
  React.useEffect(() => {
    let isGone = false
    setLoaded({ state: 'loading' })
    const beside = (name: string) => (isBeside(name) ? readFile(pathBeside(filePath, name)).catch(() => null) : Promise.resolve(null))
    void readFile(filePath)
      .then(bytes => loadModel(filePath, bytes, beside))
      .then(model => { if (!isGone) setLoaded({ state: 'ready', model }) })
      .catch((error: unknown) => {
        if (isGone) return
        const problem = error instanceof ModelError ? (error.problem === 'too_large' ? 'too_many' : error.problem) : null
        setLoaded({ state: 'failed', problem, words: error instanceof Error ? error.message : String(error), tooLarge: fileTooLargeOf(error) })
      })
    return () => { isGone = true }
  }, [filePath, readFile])
  return loaded
}

type Hand = 'turn' | 'zoom'

function Tool({ label, hint, icon: Icon, isPressed, onClick }: { label: string; hint: string; icon: typeof Box; isPressed?: boolean; onClick: () => void }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="secondary" size="lg" aria-pressed={isPressed} onClick={onClick} className={cn('max-sm:h-11', isPressed && 'bg-fill-pressed')}>
          <Icon aria-hidden="true" />
          {label}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{hint}</TooltipContent>
    </Tooltip>
  )
}

/** The canvas and what a hand or a key does on it. */
function ModelCanvas({ model, name, view, hand, isWire, onView, onScene, onNoGraphics }: {
  model: ShownModel
  name: string
  view: View
  hand: Hand
  isWire: boolean
  onView: (change: (view: View) => View) => void
  onScene: (scene: ModelScene | null) => void
  onNoGraphics: () => void
}) {
  const { t } = useTranslation()
  const canvasRef = React.useRef<HTMLCanvasElement>(null)
  const sceneRef = React.useRef<ModelScene | null>(null)
  const hintId = React.useId()
  const latest = React.useRef({ onScene, onNoGraphics })
  latest.current = { onScene, onNoGraphics }

  React.useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    let scene: ModelScene
    try {
      scene = createModelScene(canvas, model)
    } catch {
      latest.current.onNoGraphics()
      return
    }
    sceneRef.current = scene
    latest.current.onScene(scene)
    const sizes = new ResizeObserver(() => scene.resize())
    sizes.observe(canvas)
    return () => {
      sizes.disconnect()
      latest.current.onScene(null)
      sceneRef.current = null
      scene.free()
    }
  }, [model])
  React.useEffect(() => sceneRef.current?.show(view), [view, model])
  React.useEffect(() => sceneRef.current?.setWire(isWire), [isWire, model])

  const fingers = React.useRef(new Map<number, Point>())
  const onPointerMove = (event: React.PointerEvent) => {
    const before = fingers.current.get(event.pointerId)
    if (!before) return
    const height = event.currentTarget.clientHeight || 1
    const after = { x: event.clientX, y: event.clientY }
    const [dx, dy] = [after.x - before.x, after.y - before.y]
    if (fingers.current.size === 2) {
      const other = [...fingers.current].find(([id]) => id !== event.pointerId)![1]
      onView(now => pinched(now, [before, other], [after, other], height))
    } else if ((event.buttons & 6) !== 0 || event.shiftKey) onView(now => moved(now, dx / height, dy / height))
    else if (hand === 'zoom') onView(now => zoomed(now, Math.exp((-dy / height) * 3)))
    else onView(now => turned(now, (dx / height) * Math.PI, (dy / height) * Math.PI))
    fingers.current.set(event.pointerId, after)
  }
  const letGo = (event: React.PointerEvent) => { fingers.current.delete(event.pointerId) }

  // React's own listener cannot keep the page from scrolling
  React.useEffect(() => {
    const canvas = canvasRef.current
    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      const lines = event.deltaMode === 1 ? 30 : event.deltaMode === 2 ? 300 : 1
      onView(now => zoomed(now, Math.exp(Math.max(-1, Math.min(1, -event.deltaY * lines * 0.0015)))))
    }
    canvas?.addEventListener('wheel', onWheel, { passive: false })
    return () => canvas?.removeEventListener('wheel', onWheel)
  }, [onView])

  return (
    <div
      role="group"
      tabIndex={0}
      aria-label={t('preview.model.canvas', { name })}
      aria-describedby={hintId}
      data-testid="model-canvas"
      data-view={JSON.stringify(view)}
      onKeyDown={(event) => {
        if (event.ctrlKey || event.metaKey || event.altKey) return
        const next = viewByKey(view, event.key, event.shiftKey)
        if (!next) return
        event.preventDefault()
        onView(now => viewByKey(now, event.key, event.shiftKey) ?? now)
      }}
      className="relative min-h-0 flex-1 overflow-hidden rounded-lg bg-gradient-to-b from-fill-hover to-fill-pressed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
    >
      <canvas
        ref={canvasRef}
        role="img"
        aria-label={name}
        className={cn('absolute inset-0 size-full touch-none', hand === 'zoom' ? 'cursor-zoom-in' : 'cursor-grab active:cursor-grabbing')}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId)
          fingers.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
        }}
        onPointerMove={onPointerMove}
        onPointerUp={letGo}
        onPointerCancel={letGo}
        // The right button moves the model
        onContextMenu={event => event.preventDefault()}
      />
      <p id={hintId} className="sr-only">{t('preview.model.keys')}</p>
    </div>
  )
}

export function ModelPreviewOverlay({ filePath, onClose, readFile, hasChat, theme = 'light' }: ModelPreviewOverlayProps) {
  const { t, i18n } = useTranslation()
  const { onImageContextAction } = usePlatform()
  const loaded = useModel(filePath, readFile)
  const [view, setView] = React.useState<View>(FIRST_VIEW)
  const [hand, setHand] = React.useState<Hand>('turn')
  const [isWire, setIsWire] = React.useState(false)
  const [hasNoGraphics, setHasNoGraphics] = React.useState(false)
  const [isTaking, setIsTaking] = React.useState(false)
  const scene = React.useRef<ModelScene | null>(null)
  const name = filePath.split(/[\\/]/).pop() || filePath
  const reasonId = React.useId()

  React.useEffect(() => {
    setView(FIRST_VIEW)
    setHasNoGraphics(false)
  }, [filePath])

  const failed = loaded.state === 'failed' ? loaded : null
  const problem = hasNoGraphics ? 'no_graphics' : (failed?.problem ?? null)
  const error = useLoadErrorBanner({
    label: t('preview.model.failed'),
    message: problem ? t(PROBLEMS[problem]) : (failed?.words ?? null),
    tooLarge: failed?.tooLarge ?? null,
    filePath,
  })
  const model = loaded.state === 'ready' && !hasNoGraphics ? loaded.model : null

  const takePicture = async () => {
    if (!scene.current || !onImageContextAction || isTaking) return
    setIsTaking(true)
    try {
      const picture = await scene.current.picture()
      const address = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result))
        reader.onerror = () => reject(reader.error)
        reader.readAsDataURL(picture)
      })
      // It says itself why it did not work
      if (await onImageContextAction('add-to-chat', { src: address, name: `${name.replace(/\.[^.]+$/, '')}.png` })) toast.success(t('preview.model.pictureAdded'))
    } catch (error) {
      toast.error(t('preview.model.pictureFailed'), { description: error instanceof Error ? error.message : undefined })
    } finally {
      setIsTaking(false)
    }
  }

  const number = (value: number, digits: Intl.NumberFormatOptions = {}) => value.toLocaleString(i18n.language, digits)
  const size = model && model.size.sides.map(side => number(side, { maximumSignificantDigits: 4 })).join(' × ')

  return (
    <PreviewOverlay isOpen onClose={onClose} theme={theme} fill={!error} filePath={filePath} typeBadge={{ icon: Box, label: t('preview.model.badge'), variant: 'blue' }} error={error}>
      {loaded.state === 'loading' && (
        <div role="status" className="flex flex-1 items-center justify-center gap-2 text-label text-secondary">
          <Spinner />
          {t('preview.model.loading')}
        </div>
      )}
      {model && (
        <div className="flex min-h-0 flex-1 flex-col gap-3 p-4" data-testid="model-viewer">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-label-sm text-secondary">
            <p data-testid="model-facts">
              {t('preview.model.triangles', { count: model.triangles, number: number(model.triangles) })}
              {' · '}
              {model.size.unit ? `${size} ${model.size.unit}` : t('preview.model.noUnit', { size })}
            </p>
            {model.missing.length > 0 && <p role="status">{t('preview.model.missing', { count: model.missing.length, names: model.missing.slice(0, 3).join(', ') })}</p>}
          </div>
          <ModelCanvas
            model={model}
            name={name}
            view={view}
            hand={hand}
            isWire={isWire}
            onView={setView}
            onScene={(next) => { scene.current = next }}
            onNoGraphics={() => setHasNoGraphics(true)}
          />
          <div className="flex flex-wrap items-center gap-2">
            <div role="group" aria-label={t('preview.model.tools')} className="flex flex-wrap items-center gap-2">
              <Tool label={t('preview.model.turn')} hint={t('preview.model.turnHint')} icon={Rotate3d} isPressed={hand === 'turn'} onClick={() => setHand('turn')} />
              <Tool label={t('preview.model.zoom')} hint={t('preview.model.zoomHint')} icon={ZoomIn} isPressed={hand === 'zoom'} onClick={() => setHand('zoom')} />
              <Tool label={t('preview.model.fit')} hint={t('preview.model.fitHint')} icon={Maximize2} onClick={() => setView(fitted)} />
              <Tool label={t('preview.model.above')} hint={t('preview.model.aboveHint')} icon={SquareArrowDown} onClick={() => setView(FROM_ABOVE)} />
              <Tool label={t('preview.model.wire')} hint={t('preview.model.wireHint')} icon={Grid3x3} isPressed={isWire} onClick={() => setIsWire(is => !is)} />
            </div>
            {onImageContextAction && (
              <div className="ml-auto flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
                {!hasChat && <span id={reasonId} className="text-label-sm text-secondary">{t('preview.model.noChat')}</span>}
                <Button size="lg" className="max-sm:h-11" disabled={!hasChat || isTaking} aria-describedby={hasChat ? undefined : reasonId} onClick={() => void takePicture()}>
                  <ImagePlus aria-hidden="true" />
                  {t('preview.model.picture')}
                </Button>
              </div>
            )}
          </div>
        </div>
      )}
    </PreviewOverlay>
  )
}
