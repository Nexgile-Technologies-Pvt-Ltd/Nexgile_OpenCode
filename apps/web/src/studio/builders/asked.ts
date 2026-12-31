/** What the report of who builds shows, as it stands in the address (docs/agents/who-builds.md). */
import { STUDIO_BUILDERS_BY, STUDIO_BUILDERS_COLUMNS, STUDIO_USUAL_BUILDERS_COLUMNS, type StudioBuildersBy, type StudioBuildersColumn } from '@nexgile/platform-client'
import { studioBuildersPath } from '../paths'
import { askedAbout, type Asked as AskedAbout } from '../report/asked'

export type Asked = AskedAbout<StudioBuildersBy, StudioBuildersColumn>
export const thenOf = (by: StudioBuildersBy): readonly StudioBuildersBy[] => STUDIO_BUILDERS_BY.filter((one) => one !== by)
export const BUILDERS_ADDRESS = askedAbout<StudioBuildersBy, StudioBuildersColumn>({
  by: STUDIO_BUILDERS_BY, usualBy: 'person', thenOf, columns: STUDIO_BUILDERS_COLUMNS, usualColumns: STUDIO_USUAL_BUILDERS_COLUMNS, memory: 'nexgile.studio.buildersColumns', path: studioBuildersPath,
})
export const { USUAL, askedOf, askedPath, questionOf } = BUILDERS_ADDRESS
