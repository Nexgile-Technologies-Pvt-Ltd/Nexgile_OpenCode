/** "Change the text" (#2147): the agent gets the text that the person would have wanted, and can ask again with it. For the Runtime that is a no with the input that they want. */
import { nameOf } from '@nexgile/agent-spec/values'
import { useId, useRef, useState, type FormEvent } from 'react'
import { useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { FIELD } from '../../ui/field.ts'
import { visible } from '../../ui/outside.ts'
import type { Approval } from '../words.ts'

/** The fields of the input that people will read word for word: what the system shows of it is exactly what stands in them. Without an agent nobody could take another text. */
export function textsOf({ agent, takesBack, input, shows }: Pick<Approval, 'agent' | 'takesBack' | 'input' | 'shows'>): string[] {
  if (agent === null || takesBack || shows === null) return []
  const read = new Set(shows.parts.flatMap(({ title, text }) => [title, text]))
  return Object.entries(input).flatMap(([name, value]) => (typeof value === 'string' && value !== '' && read.has(value) ? [name] : []))
}

export function ChangeText({ view, isOff, onSend }: { view: Approval; isOff: boolean; onSend(reason: string, wanted: Record<string, unknown>): void }) {
  const { t } = useTexts()
  const id = useId()
  const [isSame, setSame] = useState(false)
  const form = useRef<HTMLFormElement>(null)
  const names = textsOf(view)
  const send = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault()
    const written = Object.fromEntries(names.map((name) => [name, (event.currentTarget.elements.namedItem(name) as HTMLTextAreaElement).value.trim()]))
    const isChanged = names.some((name) => written[name] !== '' && written[name] !== view.input[name])
    setSame(!isChanged)
    if (isChanged) onSend(t('inbox.agent.reason'), { ...view.input, ...written })
    else form.current?.querySelector('textarea')?.focus()
  }
  return (
    <form ref={form} onSubmit={send} className="space-y-3">
      <p id={`${id}-more`} className="text-label text-secondary">{t(view.isTheirsAlone ? 'inbox.agent.text.own' : 'inbox.agent.text.more')}</p>
      {names.map((name) => (
        <label key={name} className="block text-label">
          <span className="mb-1 block font-medium break-words">{visible(nameOf([name], view.inputFields))}</span>
          <textarea name={name} dir="auto" rows={Math.min(12, 3 + Math.floor(String(view.input[name]).length / 120))} defaultValue={String(view.input[name])} aria-invalid={isSame} aria-describedby={`${id}-more${isSame ? ` ${id}-error` : ''}`} className={`${FIELD} py-1`} />
        </label>
      ))}
      {isSame && <p id={`${id}-error`} className="text-label font-medium text-destructive">{t('inbox.agent.same')}</p>}
      <Button type="submit" disabled={isOff}>{t('inbox.agent.send')}</Button>
    </form>
  )
}
