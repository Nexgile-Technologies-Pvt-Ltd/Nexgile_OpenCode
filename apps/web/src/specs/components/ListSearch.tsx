import type { InputHTMLAttributes } from 'react'
import { Search } from 'lucide-react'

export function ListSearch(props: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <div className="relative min-w-0">
      <Search aria-hidden="true" className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
      <input {...props} type="search" className="w-full border bg-background ps-9 pe-3 text-label-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" />
    </div>
  )
}

/** The search field in the line above a list, where its name is only read out. */
export function LineSearch({ label, ...props }: InputHTMLAttributes<HTMLInputElement> & { id: string; label: string }) {
  return (
    <div className="w-full min-w-0 sm:w-64 [&_input]:h-9 [&_input]:rounded-md [&_input]:border-border">
      <label htmlFor={props.id} className="sr-only">{label}</label>
      <ListSearch {...props} />
    </div>
  )
}
