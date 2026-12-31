/** The part that each form about a secret has: what is written, what is wrong with it, and what the Runtime said about one of its fields. */
import { useRef, useState } from 'react'
import { ApiError } from '../../api/client.ts'
import { useAnswer, useNow, useTexts } from '../../state/console.tsx'
import { dayOf } from '../../ui/time.ts'
import { type Draft, problemsOf } from '../draft.ts'

export function useAbout(area: string, first: Draft, { isNew, isOpen }: { isNew: boolean; isOpen: boolean }) {
  const { t } = useTexts()
  const [draft, setDraft] = useState(first)
  const [wrong, setWrong] = useState<ReadonlyMap<string, string>>(new Map())
  const { data: choices } = useAnswer('secrets.choices', { params: { area } }, { waits: !isOpen })
  const now = useNow(60_000)
  const before = useRef(first.renewBy)
  const show = (problems: ReadonlyMap<string, string>): void => {
    setWrong(problems)
    const [field] = problems.keys()
    if (field !== undefined) requestAnimationFrame(() => document.querySelector<HTMLElement>(`dialog[open] [data-field="${CSS.escape(field)}"] :is(input, select, textarea)`)?.focus())
  }
  return {
    draft, wrong, choices,
    begin(from: Draft): void {
      before.current = from.renewBy
      setDraft(from)
      setWrong(new Map())
    },
    change(more: Partial<Draft>): void {
      setDraft((last) => ({ ...last, ...more }))
      const fields = Object.keys(more)
      setWrong((last) => new Map([...last].filter(([field]) => !fields.includes(field) && !(field === 'name' && fields.includes('title')))))
    },
    /** `more`: what else is missing in the form. False: something is, and the form says it. */
    isReady(more: ReadonlyMap<string, string> = new Map()): boolean {
      const problems = new Map([...problemsOf(t, draft, { today: choices?.today ?? dayOf(now), before: before.current, isNew }), ...more])
      show(problems)
      return problems.size === 0
    },
    /** What the Runtime found wrong stands beside its field, too. */
    async sending<T>(ask: () => Promise<T>): Promise<T> {
      try {
        return await ask()
      } catch (error) {
        if (error instanceof ApiError) show(new Map(error.fields.flatMap(({ field, message }) => (OWN.includes(field) ? [[field, error.reason === 'exists' ? t('secrets.shortName.there') : message] as const] : []))))
        throw error
      }
    },
  }
}
const OWN = ['title', 'name', 'about', 'owner', 'renewBy', 'place', 'reference', 'value', 'purposes', 'user', 'until']
