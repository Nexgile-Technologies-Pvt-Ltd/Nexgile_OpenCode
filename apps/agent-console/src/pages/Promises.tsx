/** `areas/<area>/promises`: what agents have promised in letters and answers, and nobody has it (#2215, docs/agents/promises.md). */
import { PromiseList } from '../promises/pages/PromiseList.tsx'
import { NoSuchPage } from '../shell/NoSuchPage.tsx'
import type { ConsolePageProps } from './index.ts'

export function Promises({ area, rest }: ConsolePageProps) {
  return rest.length === 0 ? <PromiseList area={area} /> : <NoSuchPage />
}
