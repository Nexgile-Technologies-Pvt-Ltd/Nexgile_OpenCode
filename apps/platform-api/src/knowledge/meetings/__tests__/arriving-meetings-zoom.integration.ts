/** KNW-6 (#1945): meetings that arrive from the made-up Zoom (./meetings-cases.ts). Run by `bun run test:platform` with TEST_DATABASE_URL. */
import { describeCases } from './meetings-cases.ts'

describeCases('zoom_meetings')
