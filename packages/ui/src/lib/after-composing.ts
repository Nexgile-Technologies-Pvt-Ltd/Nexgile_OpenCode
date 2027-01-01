/**
 * A field that writes what somebody types in another way, such as in capitals. An input method puts a word together in the field first, and whoever changes the
 * field meanwhile breaks the word or doubles it. So the change waits until the word is chosen.
 */
import type { ChangeEvent, CompositionEvent } from 'react'

type Field = HTMLInputElement | HTMLTextAreaElement

/** `{...afterComposing(setName, (typed) => typed.toUpperCase())}` in the place of `onChange`. */
export const afterComposing = (write: (value: string) => void, make: (typed: string) => string) => ({
  onChange: ({ target, nativeEvent }: ChangeEvent<Field>): void => write((nativeEvent as InputEvent).isComposing ? target.value : make(target.value)),
  onCompositionEnd: ({ currentTarget }: CompositionEvent<Field>): void => write(make(currentTarget.value)),
})
