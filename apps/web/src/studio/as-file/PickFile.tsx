/** Where a person chooses a file or drops one. What happens with it says whoever asks. */
import { useId, useRef, useState } from 'react'
import { FileUp } from 'lucide-react'
import { SecondaryButton } from '../../pages/page-parts'

export interface PickFileProps {
  /** What the window of the system shows first, such as ".zip,.tar". */
  accept?: string
  /** What can be chosen, and what happens then. */
  hint: string
  /** The words on the button. */
  children: string
  disabled: boolean
  isMany?: boolean
  onFiles(files: readonly File[]): void
}

export function PickFile({ accept, hint, children, disabled, isMany = false, onFiles }: PickFileProps) {
  const picker = useRef<HTMLInputElement>(null)
  const id = useId()
  const [isOver, setOver] = useState(false)
  return (
    <div
      className={`flex min-w-0 flex-wrap items-center gap-3 rounded-lg border border-dashed border-[color:var(--border-control)] bg-sunken p-3 sm:p-4 ${isOver ? 'outline-2 outline-offset-2 outline-dashed outline-accent' : ''}`}
      onDragOver={(event) => {
        if (disabled || !event.dataTransfer.types.includes('Files')) return
        event.preventDefault()
        event.dataTransfer.dropEffect = 'copy'
        setOver(true)
      }}
      onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false) }}
      onDrop={(event) => {
        setOver(false)
        if (!event.dataTransfer.types.includes('Files')) return
        event.preventDefault()
        if (!disabled) onFiles([...event.dataTransfer.files])
      }}
    >
      <SecondaryButton onClick={() => picker.current?.click()} disabled={disabled} aria-describedby={id} className="gap-1.5" data-take-in-choose=""><FileUp aria-hidden="true" className="size-4 shrink-0" />{children}</SecondaryButton>
      <p id={id} className="min-w-0 flex-1 basis-56 text-label-sm text-secondary">{hint}</p>
      <input
        ref={picker} type="file" accept={accept} multiple={isMany} hidden tabIndex={-1} data-take-in-file=""
        onChange={({ target }) => {
          const files = [...(target.files ?? [])]
          // The same file can be chosen again, after somebody repaired it
          target.value = ''
          onFiles(files)
        }}
      />
    </div>
  )
}
