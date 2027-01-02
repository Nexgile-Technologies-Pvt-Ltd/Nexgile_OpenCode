/** "Change the text" (#2147): the agent gets the text that the person would have wanted, and can ask again with it. For the Runtime that is a no with the input that they want. */
import { nameOf } from '@nexgile/agent-spec/values'
import { useId, useRef, useState, type FormEvent } from 'react'
import { useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { FIELD } from '../../ui/field.ts'
import { visible } from '../../ui/outside.ts'
import { movedIn } from '../read-first.ts'
import type { Approval } from '../words.ts'

/**
 * The fields of the input that people will read word for word: what the system shows of it is exactly what stands in them, or somebody has to finish them, or a number of
 * terms that hold on other days stands there, or it tells somebody who writes for a customer something about them, or it confirms what only the customer says, or a system says otherwise. Without an agent nobody could take another text.
 */
export function textsOf({ agent, takesBack, input, shows, unfinished, moving, otherDay, cameIn, speaksFor, onlyClaimed, standsOtherwise }: Pick<Approval, 'agent' | 'takesBack' | 'input' | 'shows' | 'unfinished' | 'moving' | 'otherDay' | 'cameIn' | 'speaksFor' | 'onlyClaimed' | 'standsOtherwise'>): string[] {
  if (agent === null || takesBack) return []
  const read = new Set(shows?.parts.flatMap(({ title, text }) => [title, text]))
  const open = new Set([...unfinished, ...movedIn(moving)].flatMap(({ path }) => (path.length === 1 ? path : [])))
  const isOfCameIn = (name: string, text: string): boolean => cameIn !== null && (cameIn.says.some(({ path, written }) => written !== null && path.length === 1 && path[0] === name) || cameIn.late.some((one) => text.includes(one)))
  const isOfOtherDay = (text: string): boolean => otherDay?.says.some((one) => text.replace(/\s+/gu, ' ').includes(one)) ?? false
  // a number alone in a field of its own is no text
  const tells = (text: string): boolean => /\s/u.test(text) && (speaksFor?.gives.some((one) => text.includes(one)) ?? false)
  const confirms = (text: string): boolean => onlyClaimed?.writes.some((one) => text.includes(one.replace(/…$/u, ''))) ?? false
  const isOtherwise = (text: string): boolean => standsOtherwise?.all.some(({ written }) => text.includes(written.replace(/…$/u, ''))) ?? false
  return Object.entries(input).flatMap(([name, value]) => (typeof value === 'string' && value !== '' && (read.has(value) || open.has(name) || isOfOtherDay(value) || isOfCameIn(name, value) || tells(value) || confirms(value) || isOtherwise(value)) ? [name] : []))
}

/** All of a letter with short lines stands there, and a long one can be rolled. */
const rowsFor = (text: string): number => Math.min(14, Math.max(3 + Math.floor(text.length / 120), text.split('\n').length + 1))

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
      <p id={`${id}-more`} className="text-label text-secondary">{t(view.isTheirsAlone ? 'inbox.agent.text.own' : view.askedBy === 'letter-check' || view.askedBy === 'language-check' ? 'inbox.agent.text.letter' : view.askedBy === 'days-check' ? 'inbox.agent.text.days' : 'inbox.agent.text.more')}</p>
      {names.map((name) => (
        <label key={name} className="block text-label">
          <span className="mb-1 block font-medium break-words">{visible(nameOf([name], view.inputFields))}</span>
          <textarea name={name} dir="auto" rows={rowsFor(String(view.input[name]))} defaultValue={String(view.input[name])} aria-invalid={isSame} aria-describedby={`${id}-more${isSame ? ` ${id}-error` : ''}`} className={`${FIELD} py-1`} />
        </label>
      ))}
      {isSame && <p id={`${id}-error`} className="text-label font-medium text-destructive">{t('inbox.agent.same')}</p>}
      <Button type="submit" disabled={isOff}>{t('inbox.agent.send')}</Button>
    </form>
  )
}
