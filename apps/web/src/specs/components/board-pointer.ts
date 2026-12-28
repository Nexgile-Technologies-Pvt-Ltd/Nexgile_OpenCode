import { PointerSensor, type PointerSensorProps } from '@dnd-kit/core'
import { endsWhenDrawn } from '@nexgile/ui/drop-when-drawn'
import { swallowClick, swallowClickOnRelease } from './swallow-click'

/** The end of a drag is no press on the card, which can be a link. A press without a drag ends here too, and stays one. */
function withoutClick(props: PointerSensorProps, release: () => void): PointerSensorProps {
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

/** The mouse, the finger or the pen on a board: a card lands where it is let go, also on a slow computer. */
export class BoardPointerSensor extends PointerSensor {
  constructor(props: PointerSensorProps) {
    const made: { sensor?: BoardPointerSensor } = {}
    super(withoutClick(endsWhenDrawn(props), () => made.sensor?.release()))
    made.sensor = this
  }

  /**
   * dnd-kit stops every click at the document for 50 ms after a drag, so that the one of the drag does nothing: that is `swallowClick`
   * here. A quick press on a card would not reach the page, and the browser would follow the link by itself.
   */
  private release(): void {
    ;(this as unknown as { documentListeners?: { removeAll(): void } }).documentListeners?.removeAll()
  }
}
