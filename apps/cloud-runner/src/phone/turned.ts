/**
 * A phone that is held on its side (MCH-8). There are three ways to count a place on it, and they agree only while it is held upright:
 * - on its glass, which does not turn: where the emulator puts a finger (`Touch` of `lib/emulator_controller.proto`);
 * - on the picture, which the emulator turns as the phone is held: what a person and an agent see, and how the runner counts everywhere else;
 * - on the screen of the app in front, which stays upright in some apps and lies on its side in some games, however the phone is held: what
 *   `uiautomator dump` says.
 * Turns are quarters to the left from upright, as Android counts them (`Surface.ROTATION_90` is 1).
 */
import type { PhoneBox, PhoneScreen } from './tree.ts'

interface Place { x: number; y: number }
interface Size { width: number; height: number }

/** `glass` is the size of the phone held upright; places are edges between pixels, so 0 and the width are both on it. */
const toGlass = ({ x, y }: Place, quarters: number, { width, height }: Size): Place =>
  [{ x, y }, { x: width - y, y: x }, { x: width - x, y: height - y }, { x: y, y: height - x }][quarters % 4]!

const fromGlass = ({ x, y }: Place, quarters: number, { width, height }: Size): Place =>
  [{ x, y }, { x: y, y: width - x }, { x: width - x, y: height - y }, { x: height - y, y: x }][quarters % 4]!

/** The pixel of the glass that lies under the pixel `at` of the picture. */
export function onGlass(at: Place, quarters: number, glass: Size): Place {
  const { x, y } = toGlass({ x: at.x + 0.5, y: at.y + 0.5 }, quarters, glass)
  return { x: Math.floor(x), y: Math.floor(y) }
}

/** What is on the screen, with its places as on the picture of a phone that is held by `quarters`. */
export function asHeld(screen: PhoneScreen, quarters: number, glass: Size): PhoneScreen {
  if (screen.quarters === quarters) return screen
  const turned = ({ left, top, right, bottom }: PhoneBox): PhoneBox => {
    const [a, b] = [{ x: left, y: top }, { x: right, y: bottom }].map(corner => fromGlass(toGlass(corner, screen.quarters, glass), quarters, glass)) as [Place, Place]
    return { left: Math.min(a.x, b.x), top: Math.min(a.y, b.y), right: Math.max(a.x, b.x), bottom: Math.max(a.y, b.y) }
  }
  return { ...screen, quarters, elements: screen.elements.map(element => ({ ...element, box: turned(element.box) })) }
}
