/** The sixty questions in PostgreSQL. `mongodb.container.ts` puts the same ones to documents. */
import { FiguresWorld } from '../figures-world.ts'
import { sixtyQuestions } from './sixty-tests.ts'

sixtyQuestions('sixty questions', () => FiguresWorld.open({ orders: 1200 }))
