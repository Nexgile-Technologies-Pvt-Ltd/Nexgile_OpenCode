/**
 * `/account/secrets` (CTL-8, docs/cloud/personal-secrets.md): passwords and keys of the person, which only the commands of their own chats, threads and terminals
 * get. Of each organisation in which `cloud.personal_secrets` is on; which one is shown stands in the address, so that signing in again comes back to it.
 */
import { OwnSecrets } from './own-secrets/OwnSecrets'
import { HowOwnSecretsWork } from './own-secrets/HowOwnSecretsWork'

export default function SecretsTab() {
  return (
    <div className="flex min-w-0 flex-col gap-6" data-account-secrets="">
      <OwnSecrets />
      <HowOwnSecretsWork />
    </div>
  )
}
