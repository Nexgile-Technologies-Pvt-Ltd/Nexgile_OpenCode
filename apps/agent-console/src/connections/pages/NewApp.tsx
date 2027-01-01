/** The page with the form for a new connection to a ready system. What the system says about itself is loaded for it, and nobody loads that of the others. */
import { loadApp } from '@nexgile/agent-connectors/late'
import { type ComponentType, type ReactNode, useMemo } from 'react'
import type { ConsolePageProps } from '../../pages/index.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { OfKind } from './NewConnection.tsx'

type Props = Pick<ConsolePageProps, 'area' | 'me'> & { wanted?: string | null; above: ReactNode }

export function NewApp({ app, ...props }: Props & { app: string | null }) {
  const page = useMemo(
    () => ({
      path: `connections/new/app/${app}`,
      load: async (): Promise<ComponentType<Props>> => {
        const description = app === null ? null : await loadApp(app)
        return (rest) => <OfKind {...rest} kind="app" app={description} />
      },
    }),
    [app],
  )
  return <OpenPage key={page.path} page={page} {...props} />
}
