/** KNW-6 (#1945): meetings that arrive from the made-up Microsoft Teams (./meetings-cases.ts). Run by `bun run test:platform` with TEST_DATABASE_URL. */
import { describeCases } from './meetings-cases.ts'

describeCases('teams_meetings')
