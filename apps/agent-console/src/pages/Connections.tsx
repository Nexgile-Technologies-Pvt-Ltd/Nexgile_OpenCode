/** `areas/<area>/connections`: the catalogue of ready connections, and `connections/ready/<system>`: all that one of them can do (docs/agents/ready-connections.md). */
import { CataloguePage } from '../systems/pages/CataloguePage.tsx'
import { SystemPage } from '../systems/pages/SystemPage.tsx'
import type { ConsolePageProps } from './index.ts'

export function Connections({ area, rest: [part, app, tab = ''] }: ConsolePageProps) {
  return part === 'ready' && app !== undefined ? <SystemPage key={app} area={area} app={app} tab={tab} /> : <CataloguePage area={area} />
}
