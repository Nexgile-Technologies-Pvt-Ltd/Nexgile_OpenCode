/** `/work/<area>/about-me`: what agents remember about whoever is signed in. */
import { MyMemory } from '../../memory/pages/MyMemory.tsx'
import { workPath } from '../../state/address.ts'
import type { WorkPageProps } from '../work-pages.ts'
import { Main } from '../WorkFrame.tsx'

export function AboutMe({ area, me }: WorkPageProps) {
  return (
    <Main>
      <MyMemory area={{ id: area.id, roles: [] }} me={me} path={workPath(area.id, 'about-me')} />
    </Main>
  )
}
