/** `ConfirmDialog` for what goes for good with the work of several people: it looks once more before it deletes (`last-look.tsx`). */
import type { ReactNode } from 'react'
import { ConfirmDialog, type ConfirmDialogProps } from '../../settings/components/ConfirmDialog'
import { wayFromHere } from '../../shell/router'
import type { Inside } from '../inside'
import { unlessGone } from '../specs-errors'
import { useLastLook } from './last-look'

export interface DeleteForGoodProps<Row> extends Omit<ConfirmDialogProps, 'danger' | 'description' | 'onConfirm'> {
  /** What goes, as the page shows it when the dialog opens. */
  row: Row
  /** The same as it is stored now; null when it is gone. */
  read(): Promise<NoInfer<Row> | null>
  inside(row: NoInfer<Row>): Inside
  /** Of what the person knows is in it. */
  description(row: Row): ReactNode
  /** Has the sentence of `specsProblem` for what it does not know itself. */
  describe: NonNullable<ConfirmDialogProps['describe']>
  remove(): Promise<unknown>
  /** `leadOn`: to another page, unless the person went to one meanwhile. */
  onDeleted(leadOn: ReturnType<typeof wayFromHere>): void
}

export function DeleteForGood<Row>({ row, read, inside, description, remove, onDeleted, children, ...dialog }: DeleteForGoodProps<Row>) {
  const { seen, look, since } = useLastLook(row, read, inside)
  return (
    <ConfirmDialog
      {...dialog}
      danger
      description={description(seen)}
      onConfirm={async () => {
        const leadOn = wayFromHere()
        await look()
        await unlessGone(remove())
        onDeleted(leadOn)
      }}
    >
      {children}
      {since}
    </ConfirmDialog>
  )
}
