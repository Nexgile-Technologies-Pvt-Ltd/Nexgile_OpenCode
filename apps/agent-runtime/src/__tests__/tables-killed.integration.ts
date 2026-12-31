/** Questions to PostgreSQL while programs and lines fall. `mongodb.container.ts` does the same with documents. */
import { FiguresWorld } from './figures-world.ts'
import { killedWhileAsked } from './tables-killed-tests.ts'

killedWhileAsked('questions about tables while programs fall', () => FiguresWorld.open({ orders: 400 }))
