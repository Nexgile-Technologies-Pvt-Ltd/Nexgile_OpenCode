/** The search for another area, over the page on which the person is: for whoever works in very many. */
import { useEffect, useId, useRef } from 'react'
import { useConsole, useTexts } from '../state/console.tsx'
import { Button } from '../ui/Button.tsx'
import { openDialog } from '../ui/open-dialog.ts'
import { AreaList, type AreaListProps } from './AreaList.tsx'

export interface AreaDialogProps extends Pick<AreaListProps, 'areas' | 'area' | 'pathOf'> {
  onClose(): void
}

export function AreaDialog({ areas, area, pathOf, onClose }: AreaDialogProps) {
  const { voice } = useConsole()
  const { t } = useTexts()
  const id = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const field = useRef<HTMLInputElement>(null)
  useEffect(() => {
    openDialog(dialog.current, voice)
    field.current?.focus()
  }, [])
  const close = () => dialog.current?.close()
  return (
    <dialog ref={dialog} aria-labelledby={id} onClose={onClose} className="m-auto w-[calc(100%-2rem)] max-w-md overflow-hidden rounded-xl border border-subtle bg-floating p-0 text-foreground shadow-elev-3">
      {/* as high as it gets with all of them, so that nothing moves while somebody writes */}
      <div className="flex h-[calc(var(--seen,100dvh)-3rem-2px)] max-h-160 flex-col">
        <h2 id={id} className="shrink-0 border-b border-subtle px-4 py-4 text-title break-words sm:px-6">
          {t('shell.chooseArea')}
        </h2>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 sm:px-6 sm:py-5">
          <AreaList areas={areas} area={area} pathOf={pathOf} onChoose={close} field={field} Heading="h3" />
        </div>
        <div className="flex shrink-0 justify-end border-t border-subtle bg-paper px-4 py-3 sm:px-6">
          <Button onClick={close}>{t('shell.left.close')}</Button>
        </div>
      </div>
    </dialog>
  )
}
