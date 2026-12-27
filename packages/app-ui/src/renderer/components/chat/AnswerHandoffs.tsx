/** Gives the chat's newest answer the places where it can go on, as the host names them (`next-steps.tsx` in @nexgile/ui shows them). */
import * as React from 'react'
import { AnswerHandoffsContext } from '@nexgile/ui'
import { useAnswerHandoffs } from '@/host'

export function AnswerHandoffsProvider({ children }: { children: React.ReactNode }) {
  const handoffs = useAnswerHandoffs()
  const value = React.useMemo(() => handoffs.map(({ id, label, Icon, run }) => ({ id, label, icon: <Icon aria-hidden />, run })), [handoffs])
  return <AnswerHandoffsContext.Provider value={value}>{children}</AnswerHandoffsContext.Provider>
}
