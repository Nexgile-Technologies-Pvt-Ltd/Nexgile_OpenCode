/** The field in which somebody writes how a branch is called (BLD-8, docs/agents/branches.md). */
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { STUDIO_BRANCH_LIMITS as L, type StudioBranch } from '@nexgile/platform-client'
import { nameFault } from './words'

/** What stands in it, and what is wrong with it. It is looked at when somebody wants to go on, and from then on with each letter. */
export function useName(first: string, others: readonly Pick<StudioBranch, 'name'>[], isWrong = false) {
  const { t } = useTranslation()
  const [name, setName] = useState(first)
  const [isTouched, setTouched] = useState(isWrong)
  const field = useRef<HTMLInputElement>(null)
  // the answer to a press can get lost, and the list may know the branch by then: the service says whether it is the person's own
  const [sent, setSent] = useState<string | null>(null)
  const fault = nameFault(name, sent === null ? others : others.filter((other) => other.name !== sent))
  return {
    name, setName,
    /** The name as it is sent, or null, and then the field has the focus. */
    asked: (): string | null => {
      setTouched(true)
      if (fault === null) {
        setSent(name.trim())
        return name.trim()
      }
      field.current?.focus()
      return null
    },
    props: { ref: field, value: name, error: isTouched && fault ? t(fault.key, fault.values) : null, dir: 'ltr' as const, autoComplete: 'off', spellCheck: false, autoCapitalize: 'none', maxLength: L.name + 50, className: 'min-w-0 font-mono' },
  }
}
