/** `areas/<area>/secrets`: the secrets of the area with a name of their own, and `areas/<area>/secrets/<name>`: one of them, with every place that uses it (docs/agents/named-secrets.md). */
import { AllSecrets } from '../secrets/pages/AllSecrets.tsx'
import type { ConsolePageProps } from './index.ts'

export const Secrets = ({ area, rest: [name] }: ConsolePageProps) => <AllSecrets key={area.id} area={area} name={name ?? null} />
