/** A button that offers files to take along, such as one to read and one for another program. */
import { ButtonLink } from './Button.tsx'
import { Menu } from './Menu.tsx'

export function FileMenu({ label, files }: { label: string; files: ReadonlyArray<{ href: string; name: string }> }) {
  return (
    <Menu label={label}>
      {(close) =>
        files.map(({ href, name }) => (
          <ButtonLink key={href} href={href} download onClick={close} className="justify-start border-transparent">
            {name}
          </ButtonLink>
        ))
      }
    </Menu>
  )
}
