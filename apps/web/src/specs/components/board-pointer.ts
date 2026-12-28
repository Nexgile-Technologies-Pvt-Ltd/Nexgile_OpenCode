import { PointerSensor, type PointerSensorProps } from '@dnd-kit/core'
import { endsWhenDrawn } from '@nexgile/ui/drop-when-drawn'
import { swallowClick, swallowClickOnRelease } from './swallow-click'

/** The end of a drag is no press on the card, which can be a link. A press without a drag ends here too, and stays one. */
function withoutClick(props: PointerSensorProps): PointerSensorProps {
  let isDragged = false
  return {
    ...props,
    onStart(from) {
      isDragged = true
      props.onStart(from)
    },
    onEnd() {
      if (isDragged) swallowClick()
      props.onEnd()
    },
    onCancel() {
      if (isDragged) swallowClickOnRelease()
      props.onCancel()
    },
  }
}

/** The mouse, the finger or the pen on a board: a card lands where it is let go, also on a slow computer. */
export class BoardPointerSensor extends PointerSensor {
  constructor(props: PointerSensorProps) {
    super(withoutClick(endsWhenDrawn(props)))
  }
}
