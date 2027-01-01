/** For a dialog about an approval: whether it is still there when the server answers, and a word in the corner for whoever went on before. */
import { useEffect, useRef, type RefObject } from 'react'
import { currentPath } from '../../shell/router'
import { tellUnsaved } from '../components/unsaved-elsewhere'
import { approvalProblem } from './model'

/** `action`: the title of the dialog, such as "Approve requirements.md". No second try from elsewhere: an approval is given with the text in sight. */
export function useStillOpen(orgId: string, file: string, action: string): { open: RefObject<boolean>; tellLeft(error: unknown): void } {
  const open = useRef(true)
  const path = useRef('')
  useEffect(() => {
    open.current = true
    path.current = currentPath()
    return () => {
      open.current = false
    }
  }, [])
  return { open, tellLeft: (error) => tellUnsaved({ orgId, name: file, action, problem: approvalProblem(error), path: path.current }) }
}
