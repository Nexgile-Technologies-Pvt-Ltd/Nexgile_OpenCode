/** One skill of an agent of another platform as a file of a package, to be copied. */
import { PackageDialog } from '../../mcp/pages/PackageDialog.tsx'
import { useConsole, useTexts } from '../../state/console.tsx'
import { visible } from '../../ui/outside.ts'

export function ForPackage({ area, connection, skill, close }: { area: string; connection: string; skill: string; close(): void }) {
  const { t } = useTexts()
  const { client } = useConsole()
  return (
    <PackageDialog
      title={t('a2a.package.of', { skill: visible(skill) })}
      about={t('a2a.package.about')}
      ask={(options) => client('other_agents.for_package', { params: { area, connection }, body: { skill } }, options)}
      close={close}
    />
  )
}
