/** The boxes, arrows and words of a map (MAP-2), as SVG: the same on the page, on paper and in a file. */
import { Fragment, memo, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react'
import { Sparkles, SquareKanban } from 'lucide-react'
import { navigateShell } from '../../shell/router'
import { openSheet, type SheetRef } from '../components/sheet-address'
import { headOf, pathOf } from './map-layout'
import { isRightToLeft } from './map-text'
import { CALLED, CHIP, CHIPS, LINE, LINE_HEIGHT, MARK, NAME, outlineOf, PAD, padOf, STATE, WORD, type Scene, type SceneArrow, type SceneBox, type SceneChip } from './map-scene'

/** In the style, which a sheet on paper leaves alone. */
const STATE_STYLE = { fontSize: STATE.size, fontWeight: STATE.weight } as const
const CHIP_STYLE = { fontSize: CHIP.size, fontWeight: CHIP.weight } as const

/** From the top of a line of text to where its letters stand. */
const base = (font: { size: number }, height: number): number => (height - font.size) / 2 + font.size * 0.86

function Lines({ lines, x, y, height, font, anchor, className }: { lines: readonly string[]; x: number; y: number; height: number; font: { size: number; weight: number }; anchor?: 'middle' | 'end'; className: string }) {
  // a text for each line, with a space between them: who reads the words of a box one after the other reads whole words
  return lines.map((line, i) => (
    <Fragment key={i}>
      <text className={className} x={x} y={y + i * height + base(font, height)} style={{ fontSize: font.size, fontWeight: font.weight }} textAnchor={anchor}>{line}</text>
      {' '}
    </Fragment>
  ))
}

/** "Do not touch", with its sign before it on the side where its words begin. */
function MarkWords({ words, width, x, anchor, top }: { words: string; width: number; x: number; anchor: 'middle' | 'end' | undefined; top: number }) {
  const beside = MARK.size + MARK.gap
  const sign = anchor === 'middle' ? x - (width + beside) / 2 : anchor === 'end' ? x - MARK.size : x
  const r = MARK.size / 2
  return (
    <g className="map-mark" data-map-mark="">
      <path transform={`translate(${sign} ${top + (LINE_HEIGHT.state - MARK.size) / 2})`} d={`M${r} .75a${r - 0.75} ${r - 0.75} 0 1 0 .01 0ZM${r} 3.6V7.1M${r} 9.4v.01`} />
      <text x={anchor === 'end' ? x - beside : sign + beside} y={top + base(STATE, LINE_HEIGHT.state)} style={STATE_STYLE} textAnchor={anchor === 'end' ? 'end' : undefined}>{words}</text>
    </g>
  )
}

/** What is drawn of one box, from its own upper left corner. */
export const BoxDrawing = memo(function BoxDrawing({ box }: { box: SceneBox }) {
  const { shape, width, state, mark } = box
  const pad = padOf(shape)
  /** Above its first line, as the size of the box counts it (`map-scene.ts`). */
  const above = shape === 'open' ? PAD : PAD - 1
  const isMiddle = shape === 'person'
  const x = isMiddle ? width / 2 : box.isRightToLeft ? width - pad : pad
  const anchor: 'middle' | 'end' | undefined = isMiddle ? 'middle' : box.isRightToLeft ? 'end' : undefined
  const text = { x, ...(anchor ? { anchor } : {}) }
  const calledTop = above + box.name.length * LINE_HEIGHT.name
  const lineTop = calledTop + box.called.length * LINE_HEIGHT.called
  const stateTop = lineTop + box.line.length * LINE_HEIGHT.line
  // the state of an open part stands beside its name
  const markTop = stateTop + (state && shape !== 'open' ? LINE_HEIGHT.state : 0)
  const outline = outlineOf(box)
  const chipAt = box.isRightToLeft ? pad : width - pad - (state?.width ?? 0) - 16
  return (
    <>
      {shape === 'group' && <path className="map-outline" d={outline} transform="translate(4 4)" />}
      <path className="map-outline" d={outline} data-map-outline="" />
      <Lines className="map-name" lines={box.name} {...text} y={above} height={LINE_HEIGHT.name} font={NAME} />
      {box.called.length > 0 && <Lines className="map-called" lines={box.called} {...text} y={calledTop} height={LINE_HEIGHT.called} font={CALLED} />}
      {box.line.length > 0 && <Lines className="map-line" lines={box.line} {...text} y={lineTop} height={LINE_HEIGHT.line} font={LINE} />}
      {state && (shape === 'open' ? (
        <>
          <rect className="map-chip" x={chipAt} y={above - 1} width={state.width + 16} height={LINE_HEIGHT.name + 2} rx={6} data-state={state.is} />
          <text className="map-state" x={chipAt + 8} y={above + base(STATE, LINE_HEIGHT.name)} style={STATE_STYLE} data-state={state.is}>{state.words}</text>
        </>
      ) : (
        <text className="map-state" x={x} y={stateTop + base(STATE, LINE_HEIGHT.state)} style={STATE_STYLE} textAnchor={anchor} data-state={state.is}>{state.words}</text>
      ))}
      {/* who reads the words one after the other reads whole words */}
      {' '}
      {mark && <MarkWords words={mark.words} width={mark.width} x={x} anchor={anchor} top={markTop} />}
    </>
  )
})

/** A feature on a box (DGN-4), or the number of those without room. One with something open has a dot before its words, so that it is told without colour. */
function ChipDrawing({ chip }: { chip: SceneChip }) {
  const { x, y, width, height, words, isOpen } = chip
  const isRtl = isRightToLeft(words)
  const dot = isOpen ? CHIPS.dot + CHIPS.afterDot : 0
  return (
    <>
      <rect className="map-feature-ground" x={x} y={y} width={width} height={height} rx={6} />
      {isOpen && <circle className="map-feature-dot" cx={isRtl ? x + width - CHIPS.pad - CHIPS.dot / 2 : x + CHIPS.pad + CHIPS.dot / 2} cy={y + height / 2} r={CHIPS.dot / 2} />}
      <text className="map-feature-words" x={isRtl ? x + width - CHIPS.pad - dot : x + CHIPS.pad + dot} y={y + base(CHIP, height)} style={CHIP_STYLE} textAnchor={isRtl ? 'end' : undefined}>{words}</text>
      {' '}
    </>
  )
}
const chipData = (chip: SceneChip) => ({ 'data-open': chip.isOpen ? '' : undefined, 'data-more': chip.id === null ? '' : undefined })

export interface ChipButtonProps {
  box: SceneBox
  chip: SceneChip
  /** What it says: the whole title, where it stands and what is open. */
  label: string
  /** Null for the number of the others, which only opens their list. */
  isPressed: boolean | null
  /** That somebody looks at a feature which does not live on its box. */
  isBack: boolean
  /** Null for the number of the others. */
  onPress(feature: string | null, box: string, from: Element): void
  /** A mouse takes hold of it, to put it on another box; null for somebody who may not. */
  onGrab: ((event: PointerEvent<Element>, feature: string, box: string) => void) | null
}
/** A chip that can be pressed: a button of its own beside the box. */
export const ChipButton = memo(function ChipButton({ box, chip, label, isPressed, isBack, onPress, onGrab }: ChipButtonProps) {
  return (
    <g
      className="map-feature"
      role="button"
      tabIndex={0}
      aria-label={label}
      aria-pressed={isPressed ?? undefined}
      onClick={(event) => event.detail < 2 && onPress(chip.id, box.id, event.currentTarget)}
      onKeyDown={(event) => {
        if ((event.key !== 'Enter' && event.key !== ' ') || event.altKey || event.ctrlKey || event.metaKey) return
        event.preventDefault()
        if (!event.repeat) onPress(chip.id, box.id, event.currentTarget)
      }}
      onPointerDown={(event) => {
        if (chip.id !== null && event.button === 0 && event.pointerType !== 'touch') onGrab?.(event, chip.id, box.id)
      }}
      data-map-feature={chip.id ?? 'more'}
      data-map-feature-of={box.id}
      data-strong={isBack ? false : undefined}
      {...chipData(chip)}
    >
      <title>{label}</title>
      <g aria-hidden="true"><ChipDrawing chip={chip} /></g>
    </g>
  )
})

/** At a corner of a box: which steps of a request it takes part in. The words of the steps stand under the picture. */
export function StepMark({ box, steps }: { box: SceneBox; steps: readonly number[] }) {
  const words = steps.length > 3 ? `${steps.slice(0, 3).join(', ')} …` : steps.join(', ')
  const width = Math.max(20, 12 + words.length * 6.5)
  return (
    <g className="map-step" aria-hidden="true" transform={`translate(${box.isRightToLeft ? box.x + box.width - width + 8 : box.x - 8} ${box.y - 10})`} data-map-step={steps.join(' ')}>
      <rect width={width} height={20} rx={10} />
      <text x={width / 2} y={base(CHIP, 20)} textAnchor="middle" style={CHIP_STYLE}>{words}</text>
    </g>
  )
}

export const ArrowDrawing = memo(function ArrowDrawing({ arrow, isNear = false, isStrong }: { arrow: SceneArrow; isNear?: boolean; isStrong?: boolean | undefined }) {
  const { words } = arrow
  return (
    <g className="map-arrow" data-map-arrow={`${arrow.from}>${arrow.to}`} data-near={isNear ? '' : undefined} data-strong={isStrong}>
      <path className="map-arrow-line" d={pathOf(arrow.points)} />
      <path className="map-arrow-head" d={headOf(arrow.points)} />
      {words && <Lines className="map-word" lines={words.lines} x={words.x + 2} y={words.y} height={LINE_HEIGHT.word} font={WORD} />}
    </g>
  )
})

/** How a box says what it is, to the styles. */
export const dataOf = (box: SceneBox) => ({ 'data-shape': box.shape, 'data-state': box.state?.is, 'data-inside': box.isInside ? '' : undefined })

/** The whole map without anything to press: for paper and for a file. */
export const MapPaper = memo(function MapPaper({ scene, title }: { scene: Scene; title: string }) {
  return (
    <svg className="map-svg map-paper" viewBox={`0 0 ${Math.ceil(scene.width)} ${Math.ceil(scene.height)}`} role="img" aria-label={title} data-map-paper="">
      {scene.boxes.map((box) => (
        <g key={box.id} className="map-box" transform={`translate(${box.x} ${box.y})`} {...dataOf(box)}>
          <BoxDrawing box={box} />
          {box.chips.map((chip) => <g key={chip.id ?? 'more'} className="map-feature" {...chipData(chip)}><ChipDrawing chip={chip} /></g>)}
        </g>
      ))}
      {scene.arrows.map((arrow) => <ArrowDrawing key={`${arrow.from}>${arrow.to}`} arrow={arrow} />)}
    </svg>
  )
})

/** The work on a box, as its sign leads to it. */
export interface WorkSign {
  /** What it says: the item and what it is at, or how many there are. */
  label: string
  /** The item's page; of several that of the box, which lists them. */
  href: string
  sheet: SheetRef | null
  isAgent: boolean
}
/** In the picture's own units: a finger hits the ring around the sign too. */
const SIGN = { radius: 11, reach: 16, icon: 13 } as const

/** A quiet sign on the corner of a box that somebody works on. It is a link of its own beside the box, not in it. */
export const WorkMark = memo(function WorkMark({ box, sign }: { box: SceneBox; sign: WorkSign }) {
  const Icon = sign.isAgent ? Sparkles : SquareKanban
  const corner = box.shape === 'person' ? 30 : 16
  return (
    <g transform={`translate(${box.x + (box.isRightToLeft ? corner : box.width - corner)} ${box.y})`}>
      <a
        className="map-sign"
        href={sign.href}
        aria-label={sign.label}
        draggable={false}
        onClick={(event) => {
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return
          event.preventDefault()
          if (event.detail >= 2) return
          if (sign.sheet) openSheet(sign.sheet, { from: event.currentTarget })
          else navigateShell(sign.href)
        }}
        data-map-sign={box.id}
      >
        <title>{sign.label}</title>
        <circle className="map-sign-reach" r={SIGN.reach} />
        <circle className="map-sign-ring" r={SIGN.radius} />
        <Icon aria-hidden="true" x={-SIGN.icon / 2} y={-SIGN.icon / 2} width={SIGN.icon} height={SIGN.icon} />
      </a>
    </g>
  )
})

export interface BoxButtonProps {
  box: SceneBox
  label: string
  /** Of a part with pieces and of a group: whether they are shown. */
  isOpen: boolean | null
  /** Its page is open beside the map, or what is known of it stands under the picture. */
  isCurrent: boolean
  /** While the person looks at one feature: whether it lives here. */
  isStrong?: boolean | undefined
  onPress(id: string, from: Element): void
  onNear(id: string | null): void
}
/** A box that can be pressed. */
export const BoxButton = memo(function BoxButton({ box, label, isOpen, isCurrent, isStrong, onPress, onNear }: BoxButtonProps) {
  // a part that this person is told nothing of (DGN-4): there is nothing to press
  if (box.state?.is === 'hidden') return <g className="map-box" transform={`translate(${box.x} ${box.y})`} role="img" aria-label={label} data-strong={isStrong} {...dataOf(box)}><g aria-hidden="true"><BoxDrawing box={box} /></g></g>
  const press = (event: MouseEvent<SVGGElement> | KeyboardEvent<SVGGElement>) => onPress(box.id, event.currentTarget)
  return (
    <g
      className="map-box"
      transform={`translate(${box.x} ${box.y})`}
      role="button"
      tabIndex={0}
      aria-label={label}
      aria-expanded={isOpen ?? undefined}
      aria-current={isCurrent ? 'true' : undefined}
      // the second press of a double one would close the part again, or open what stands there now
      onClick={(event) => event.detail < 2 && press(event)}
      onKeyDown={(event) => {
        if ((event.key !== 'Enter' && event.key !== ' ') || event.altKey || event.ctrlKey || event.metaKey) return
        event.preventDefault()
        if (!event.repeat) press(event)
      }}
      onPointerEnter={() => onNear(box.id)}
      onPointerLeave={() => onNear(null)}
      onFocus={() => onNear(box.id)}
      onBlur={() => onNear(null)}
      data-map-box={box.id}
      data-strong={isStrong}
      {...dataOf(box)}
    >
      {/* the label says it all */}
      <g aria-hidden="true"><BoxDrawing box={box} /></g>
    </g>
  )
})
