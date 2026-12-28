/** The page with the form for a new connection to a ready system. All systems of the catalogue stand here, so nobody loads this who connects something else. */
import { SUMMARIES } from '@nexgile/agent-connectors/catalogue'
import type { ReactNode } from 'react'
import type { ConsolePageProps } from '../../pages/index.ts'
import { OfKind } from './NewConnection.tsx'

export function NewApp({ app, ...props }: Pick<ConsolePageProps, 'area' | 'me'> & { app: string | null; above: ReactNode }) {
  return <OfKind {...props} kind="app" app={SUMMARIES.find(({ id }) => id === app) ?? null} />
}
