/** Who may add and change connections on a page. */
import { type AreaOfMe, maySee } from '../pages/index.ts'

/** Only an administrator saves one, and only where pages may change settings. */
export const mayConnect = ({ roles, features }: Pick<AreaOfMe, 'roles' | 'features'>, needs: 'connections.save' | 'other_agents.save' = 'connections.save'): boolean => maySee({ needs }, roles) && (features?.includes('settings') ?? false)
