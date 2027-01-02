import type { AreaSettings } from './settings.ts'

/** Whether the file with the settings calls an area one for tests (docs/agents/runtime.md, "An area for tests says so"). What leaves such an area says so. */
export const isSaidForTests = ({ areas }: { areas: ReadonlyArray<Pick<AreaSettings, 'id' | 'isSaidForTests'>> }, area: string): boolean => areas.some((one) => one.id === area && one.isSaidForTests)
