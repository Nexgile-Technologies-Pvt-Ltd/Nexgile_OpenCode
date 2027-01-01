/** Text from outside, line by line as it was written: a program, or what it printed. A long one is scrolled in its place, and on paper it is whole. */
import { visible } from './outside.ts'

/** `role`: a `group` where many of the same name stand on a page, because a page has only a few regions. */
export function Written({ title, text, role = 'region' }: { title: string; text: string; role?: 'region' | 'group' }) {
  return (
    <pre tabIndex={0} role={role} aria-label={visible(title)} className="mt-1 max-h-80 overflow-auto rounded-md bg-sunken p-3 font-mono text-mono-ui whitespace-pre-wrap wrap-anywhere print:max-h-none">
      {visible(text)}
    </pre>
  )
}
