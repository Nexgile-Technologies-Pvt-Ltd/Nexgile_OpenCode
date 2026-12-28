/** A button that offers files to take along, such as one to read and one for another program. */
import { useEffect, useRef } from 'react'
import { ButtonLink } from './Button.tsx'

export function FileMenu({ label, files }: { label: string; files: ReadonlyArray<{ href: string; name: string }> }) {
  const box = useRef<HTMLDetailsElement>(null)
  const close = (): void => box.current?.removeAttribute('open')
  useEffect(() => {
    const away = ({ target }: Event): void => {
      if (!box.current?.contains(target as Node)) close()
    }
    document.addEventListener('pointerdown', away)
    document.addEventListener('focusin', away)
    return () => {
      document.removeEventListener('pointerdown', away)
      document.removeEventListener('focusin', away)
    }
  }, [])
  return (
    <details
      ref={box}
      className="relative"
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !box.current?.open) return
        event.stopPropagation()
        close()
        box.current.querySelector('summary')?.focus()
      }}
    >
      <summary className="inline-flex min-h-9 cursor-pointer list-none items-center rounded-lg border border-subtle bg-paper px-3 py-1.5 text-label-sm font-semibold hover:bg-fill-hover pointer-coarse:min-h-11 [&::-webkit-details-marker]:hidden">{label}</summary>
      <div className="absolute start-0 z-20 mt-1 flex w-60 max-w-[calc(100vw-2rem)] flex-col gap-1 rounded-lg border border-subtle bg-floating p-2 shadow-elev-3 sm:start-auto sm:end-0">
        {files.map(({ href, name }) => (
          <ButtonLink key={href} href={href} download onClick={close} className="justify-start border-transparent">
            {name}
          </ButtonLink>
        ))}
      </div>
    </details>
  )
}
