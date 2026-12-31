/** The shop as customers see it. */
import { serve } from '../../../packages/common/src/service.ts'
import { shopRoutes } from './routes.ts'
import { realServices } from './services.ts'

serve('shop', shopRoutes(realServices()))
