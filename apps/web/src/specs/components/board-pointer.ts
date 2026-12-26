import { PointerSensor, type PointerSensorProps } from '@dnd-kit/core'
import { endsWhenDrawn } from '@nexgile/ui/drop-when-drawn'

/** The mouse, the finger or the pen on a board: a card lands where it is let go, also on a slow computer. */
export class BoardPointerSensor extends PointerSensor {
  constructor(props: PointerSensorProps) {
    super(endsWhenDrawn(props))
  }
}
