/** Chooses the file of a saved knowledge base, or all files of one that did not fit into one, and says what is wrong with them. */
import { useRef, useState } from 'react'
import type { TextKey } from '../../i18n/index.ts'
import { useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { readSaved, type SavedBase, type SavedProblem, SavedWrong } from '../saved-base.ts'

const WRONG: Record<SavedProblem, TextKey> = { not_one: 'bases.add.saved.notOne', damaged: 'bases.add.saved.damaged', newer: 'bases.add.saved.newer', different: 'bases.add.saved.different' }

export interface ReadSavedProps {
  onRead(saved: SavedBase): void
}

/** What becomes of files that somebody has chosen here or dropped elsewhere on the page. */
export function useSaved(onRead: (saved: SavedBase) => void): { state: 'no' | 'reads' | SavedProblem; read(files: readonly File[]): Promise<void> } {
  const [state, setState] = useState<'no' | 'reads' | SavedProblem>('no')
  const read = async (files: readonly File[]): Promise<void> => {
    if (files.length === 0) return
    setState('reads')
    try {
      const saved = await readSaved(files)
      setState('no')
      onRead(saved)
    } catch (error) {
      // a file that was moved, or that the browser cannot open any more
      setState(error instanceof SavedWrong ? error.problem : 'damaged')
    }
  }
  return { state, read }
}

export function SavedState({ state }: { state: ReturnType<typeof useSaved>['state'] }) {
  const { t } = useTexts()
  return (
    <div role="alert" className="text-label empty:hidden">
      {state === 'reads' ? <p>{t('bases.add.saved.reads')}</p> : state !== 'no' && <Notice kind="bad">{t(WRONG[state])}</Notice>}
    </div>
  )
}

/** In the dialog for a new base: its name and what it is for come out of the file, and the documents afterwards. */
export function ReadSaved({ onRead }: ReadSavedProps) {
  const { t } = useTexts()
  const files = useRef<HTMLInputElement>(null)
  const { state, read } = useSaved(onRead)
  return (
    <div className="space-y-2">
      <Button onClick={() => files.current?.click()}>{t('bases.new.fromFile')}</Button>
      <input
        ref={files} type="file" accept=".zip,application/zip" multiple className="hidden" tabIndex={-1} data-chooser="saved"
        onChange={({ currentTarget }) => {
          const chosen = [...(currentTarget.files ?? [])]
          currentTarget.value = ''
          void read(chosen)
        }}
      />
      <SavedState state={state} />
    </div>
  )
}
