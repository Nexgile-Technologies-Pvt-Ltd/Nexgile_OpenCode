/** CLI-4: the question behind **VS Code on your computer**, which is loaded only when somebody asks it. */
import { lazy, Suspense } from 'react'
import { i18n } from '@nexgile/shared/i18n'
import { withCoworkStrings } from '../../app-strings'
import type { ComputerEditor } from './computer-editor'

const OnYourComputer = lazy(withCoworkStrings(i18n, () => import('./OnYourComputer')))

export function OnYourComputerQuestion({ editor, workspace }: { editor: ComputerEditor; workspace: { id: string; name: string } }) {
  const place = editor.usePlace()
  return place && <Suspense fallback={null}><OnYourComputer workspace={workspace} place={place} onClose={editor.close} /></Suspense>
}
