/** MCH-11: the parts of an iPhone's screen, as macOS says them of the simulator (`../../screen/own/parts.ts`), in the words of `../tree.ts`. */
import type { SaidPart } from '../../screen/own/parts.ts'
import type { PhoneElement, PhoneScreen } from '../tree.ts'

export interface Shape { width: number; height: number }

/** By what macOS calls it, and what it calls it more exactly. */
const ROLES: Readonly<Record<string, { role: string; takesTouch?: true }>> = {
  AXButton: { role: 'button', takesTouch: true },
  AXLink: { role: 'link', takesTouch: true },
  AXTextField: { role: 'textbox', takesTouch: true },
  AXSecureTextField: { role: 'textbox', takesTouch: true },
  AXSearchField: { role: 'textbox', takesTouch: true },
  AXTextArea: { role: 'textbox', takesTouch: true },
  AXCheckBox: { role: 'switch', takesTouch: true },
  AXSwitch: { role: 'switch', takesTouch: true },
  AXSlider: { role: 'slider', takesTouch: true },
  AXPopUpButton: { role: 'button', takesTouch: true },
  AXMenuButton: { role: 'button', takesTouch: true },
  AXRadioButton: { role: 'tab', takesTouch: true },
  AXTabButton: { role: 'tab', takesTouch: true },
  AXCell: { role: 'row', takesTouch: true },
  AXStaticText: { role: 'text' },
  AXHeading: { role: 'heading' },
  AXImage: { role: 'image' },
  AXProgressIndicator: { role: 'progressbar' },
  AXBusyIndicator: { role: 'progressbar' },
  AXScrollArea: { role: 'scroll area' },
  AXTable: { role: 'scroll area' },
  AXCollection: { role: 'scroll area' },
}
const NAME_LENGTH = 300
const cut = (text: string): string => {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length > NAME_LENGTH ? `${line.slice(0, NAME_LENGTH - 1)}…` : line
}

/** `size`: that of the picture, into whose pixels every place goes. */
export function screenOfParts({ frame, parts }: { frame: SaidPart['box']; parts: readonly SaidPart[] }, size: Shape, app: string): PhoneScreen {
  const [across, down] = [size.width / frame.width, size.height / frame.height]
  const elements: PhoneElement[] = []
  for (const part of parts) {
    const kind = ROLES[part.subrole ?? ''] ?? ROLES[part.role]
    if (!kind) continue
    const within = (value: number, most: number) => Math.min(most, Math.max(0, Math.round(value)))
    const box = {
      left: within((part.box.x - frame.x) * across, size.width), top: within((part.box.y - frame.y) * down, size.height),
      right: within((part.box.x + part.box.width - frame.x) * across, size.width), bottom: within((part.box.y + part.box.height - frame.y) * down, size.height),
    }
    // what stands above or below what is shown
    if (box.right <= box.left || box.bottom <= box.top) continue
    const { role } = kind
    const isField = role === 'textbox'
    const isPassword = part.subrole === 'AXSecureTextField' || part.role === 'AXSecureTextField'
    const scrolls = role === 'scroll area'
    const name = isField ? part.label || part.title || part.hint || '' : part.label || part.title || (role === 'text' || role === 'heading' ? part.value ?? '' : '')
    if (name === '' && !kind.takesTouch && !scrolls && role !== 'progressbar') continue
    const isTyped = isField && !isPassword && part.value !== undefined && part.value !== part.hint
    elements.push({
      ref: `@e${elements.length + 1}`, role, name: cut(name),
      ...(isTyped ? { value: cut(part.value!) } : role === 'slider' && part.value !== undefined ? { value: cut(part.value) } : {}),
      ...(part.id ? { id: part.id.slice(0, 200) } : {}),
      app, box,
      ...(isPassword ? { isPassword: true as const } : {}),
      ...(part.isFocused ? { isFocused: true as const } : {}),
      ...(role === 'switch' && part.value === '1' ? { isChecked: true as const } : {}),
      ...(part.isSelected || (role === 'tab' && part.value === '1') ? { isSelected: true as const } : {}),
      ...(part.isDisabled ? { isDisabled: true as const } : {}),
      ...(kind.takesTouch ? { takesTouch: true as const } : {}),
      ...(scrolls ? { scrolls: true as const } : {}),
    })
  }
  return { app, quarters: frame.width > frame.height ? 1 : 0, elements }
}
