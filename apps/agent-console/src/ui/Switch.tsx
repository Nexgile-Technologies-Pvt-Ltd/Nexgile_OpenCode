/** On or off: a checkbox that looks like a switch. Its name stands beside it, in the same `label`. */
import type { InputHTMLAttributes } from 'react'

const TRACK = 'relative h-5 w-9 shrink-0 appearance-none rounded-full border border-control bg-fill-selected checked:border-transparent checked:bg-accent-solid disabled:opacity-50 forced-colors:appearance-auto'
const KNOB = 'before:absolute before:top-1/2 before:left-0.5 before:size-3.5 before:-translate-y-1/2 before:rounded-full before:bg-[color:var(--border-control)] checked:before:translate-x-4 checked:before:bg-on-accent forced-colors:before:hidden'
/** A thumb finds it without its name too: it is 20 pixels high, and 28 can be pressed. */
const ROOM = "after:absolute after:-inset-1 after:content-[''] forced-colors:after:hidden"

export function Switch({ isOn, onTurn, className = '', ...rest }: Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'role' | 'checked' | 'onChange'> & { isOn: boolean; onTurn(isOn: boolean): void }) {
  return <input type="checkbox" role="switch" checked={isOn} onChange={(event) => onTurn(event.target.checked)} className={`${TRACK} ${KNOB} ${ROOM} ${className}`} {...rest} />
}
