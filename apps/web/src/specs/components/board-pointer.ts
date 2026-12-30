import type { PointerEvent, TouchEvent } from 'react'
import { PointerSensor, TouchSensor, useSensor, useSensors, type PointerSensorOptions, type PointerSensorProps, type SensorDescriptor, type SensorOptions, type TouchSensorOptions } from '@dnd-kit/core'
import { endsWhenDrawn } from '@nexgile/ui/drop-when-drawn'
import { LONG_PRESS_MS, STILL_PX } from '../../long-press'
import { swallowClick, swallowClickOnRelease } from './swallow-click'

type TouchSensorProps = ConstructorParameters<typeof TouchSensor>[0]

/** The end of a drag is no press on the card, which can be a link. A press without a drag ends here too, and stays one. */
function withoutClick<P extends PointerSensorProps | TouchSensorProps>(props: P, release: () => void): P {
  let isDragged = false
  return {
    ...props,
    onStart(from) {
      isDragged = true
      props.onStart(from)
    },
    onEnd() {
      if (isDragged) swallowClick()
      release()
      props.onEnd()
    },
    onCancel() {
      if (isDragged) swallowClickOnRelease()
      release()
      props.onCancel()
    },
  }
}

/** What dnd-kit's sensors have, and their types leave out. */
interface Inside {
  activated: boolean
  documentListeners?: { removeAll(): void }
  handleCancel(): void
}
const insideOf = (sensor: PointerSensor | TouchSensor): Inside => sensor as unknown as Inside

/**
 * dnd-kit stops every click at the document for 50 ms after a drag, so that the one of the drag does nothing: that is `swallowClick`
 * here. A quick press on a card would not reach the page, and the browser would follow the link by itself.
 */
function letClicksThrough(sensor: PointerSensor | TouchSensor | undefined): void {
  if (sensor) insideOf(sensor).documentListeners?.removeAll()
}

/** The mouse or the pen on a board: a card lands where it is let go, also on a slow computer. */
export class BoardPointerSensor extends PointerSensor {
  static override activators = PointerSensor.activators.map(({ eventName, handler }) => ({
    eventName,
    handler: (event: PointerEvent, options: PointerSensorOptions) => event.nativeEvent.pointerType !== 'touch' && handler(event, options),
  }))

  constructor(props: PointerSensorProps) {
    const made: { sensor?: BoardPointerSensor } = {}
    super(withoutClick(endsWhenDrawn(props), () => letClicksThrough(made.sensor)))
    made.sensor = this
  }
}

/** The finger: it takes a card once it rested on it, and one that moves at once scrolls the board. */
export class BoardTouchSensor extends TouchSensor {
  static override activators = TouchSensor.activators.map(({ eventName, handler }) => ({
    eventName,
    // A finger that stops a page that still rolls belongs to that scroll
    handler: (event: TouchEvent, options: TouchSensorOptions) => event.nativeEvent.cancelable && handler(event, options),
  }))

  constructor(props: TouchSensorProps) {
    const made: { sensor?: BoardTouchSensor } = {}
    const over = new AbortController()
    super(withoutClick(endsWhenDrawn(props), () => {
      over.abort()
      letClicksThrough(made.sensor)
    }))
    made.sensor = this
    // Two fingers make the page larger, and the first one may be still meanwhile
    window.addEventListener('touchstart', (event) => {
      if (event.touches.length > 1 && !insideOf(this).activated) insideOf(this).handleCancel()
    }, { signal: over.signal, passive: true })
  }
}

/** What moves the cards of a board, with the mouse, a pen or a finger. */
export const useBoardSensors = (): SensorDescriptor<SensorOptions>[] =>
  useSensors(useSensor(BoardPointerSensor, { activationConstraint: { distance: 5 } }), useSensor(BoardTouchSensor, { activationConstraint: { delay: LONG_PRESS_MS, tolerance: STILL_PX } }))
