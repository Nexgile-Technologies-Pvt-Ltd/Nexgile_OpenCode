import { forwardRef, useState, type ComponentPropsWithoutRef } from 'react'
import { KEY_MAX, normaliseKeyInput } from '../key-suggest'

interface Props extends Omit<ComponentPropsWithoutRef<'input'>, 'value' | 'onChange' | 'onCompositionEnd'> {
  value: string
  onKey: (key: string) => void
}

/**
 * The field of a project's key, which makes capitals of what is typed. The letters of an input method (Japanese, Chinese, Korean) are
 * the field's own until the word is taken: a field that changes them gets them twice ("KKAKAS" for "kas"). A key that the server refuses
 * gets the focus, so the field hands on its ref.
 */
export const ProjectKeyInput = forwardRef<HTMLInputElement, Props>(function ProjectKeyInput({ value, onKey, ...input }, ref) {
  const [word, setWord] = useState<string | null>(null)
  const take = (text: string) => {
    setWord(null)
    onKey(normaliseKeyInput(text))
  }
  return (
    <input
      {...input}
      ref={ref}
      name="key"
      autoComplete="off"
      autoCapitalize="characters"
      spellCheck={false}
      maxLength={KEY_MAX}
      value={word ?? value}
      onChange={(event) => ((event.nativeEvent as InputEvent).isComposing ? setWord(event.target.value) : take(event.target.value))}
      onCompositionEnd={(event) => take(event.currentTarget.value)}
      data-project-key-input=""
    />
  )
})
