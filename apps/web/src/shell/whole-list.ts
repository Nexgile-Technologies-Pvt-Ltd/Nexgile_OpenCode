/**
 * CTL-5: the pages where the organisation sets something for its repositories (the connections, pools of machines, sign-ins, signatures, scanners) ask for all
 * of them, also those that whoever sets it may not read at the Git host: a rule for one that they do not see would hold unseen. The platform takes this from
 * owners and admins alone, and knows it only where the feature is there.
 */
import { flagsStore } from './flags'

export const wholeList = (orgId: string): { whole?: 'true' } => (flagsStore.isSetOn(orgId, 'cloud.repository_rights') ? { whole: 'true' } : {})
