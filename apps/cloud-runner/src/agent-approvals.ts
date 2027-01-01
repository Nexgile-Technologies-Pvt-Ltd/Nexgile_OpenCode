/**
 * PRQ-9 (docs/cloud/approval-rules.md): an agent of a workspace never approves a pull request, whoever asks for it. Only a rule of the organisation does, on the platform, which
 * takes back what our account approved in another way. While `cloud.auto_approve` is off nothing is refused, as before.
 */
import { isFeatureEnabled } from './disabled-features.ts'

export const AUTO_APPROVE_FEATURE = 'cloud.auto_approve'

export const NEVER_APPROVES =
  'An agent never approves a pull request here: a person does it at the code host, or a rule that the organisation made under Settings, Automatic review. Say in your answer that it is ready to be approved.'

export const neverApproves = (): string | undefined => (isFeatureEnabled(AUTO_APPROVE_FEATURE) ? NEVER_APPROVES : undefined)
