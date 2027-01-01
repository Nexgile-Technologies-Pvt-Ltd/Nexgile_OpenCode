/** For a dialog about an approval: whether it is still there when the server answers, and a word in the corner for whoever went on before. */
import { useEffect, useRef, type RefObject } from 'react'
import { giveBack } from '../../shell/closed-typing'
import type { KeptField } from '../../shell/kept-typing'
import { currentPath } from '../../shell/router'
import { tellUnsaved } from '../components/unsaved-elsewhere'
import { approvalProblem } from './model'

/**
 * `action`: the title of the dialog, such as "Approve Requirements". No second try from elsewhere: an approval is given with the text in sight.
 * `written`: what the person wrote in it, with the name of its field. They get it back.
 */
export function useStillOpen(orgId: string, file: string, action: string, written?: Omit<KeptField, 'dialog'>): { open: RefObject<boolean>; tellLeft(error: unknown): void } {
  const open = useRef(true)
  const path = useRef('')
  useEffect(() => {
    open.current = true
    path.current = currentPath()
    return () => {
      open.current = false
    }
  }, [])
  return {
    open,
    tellLeft(error) {
      tellUnsaved({ orgId, name: file, action, problem: approvalProblem(error), path: path.current })
      if (written) giveBack(path.current, [{ dialog: action, ...written }])
    },
  }
}
