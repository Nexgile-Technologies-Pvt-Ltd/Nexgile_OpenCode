/**
 * SGN-6 on a requirements document: **Insert a shared requirement** for who may suggest in it, and **For other projects**
 * for who manages the project. Imported once by each document page, in the browser only.
 */
import { CopyPlus, Forward } from 'lucide-react'
import { flagsStore } from '../../shell/flags'
import { registerSpecDocumentAction } from '../editor/registries'
import { SHARED_REQUIREMENTS_FLAG } from './flag'
import { mayInsertShared, maySharePlace } from './model'
import { openSharedDialog } from './open-state'

const isOn = (orgId: string) => flagsStore.isOn(orgId, SHARED_REQUIREMENTS_FLAG)

if (typeof window !== 'undefined') {
  const removes = [
    registerSpecDocumentAction({
      id: 'insert-shared-requirement',
      icon: CopyPlus,
      labelKey: 'specs.shared.insert.action',
      placement: 'toolbar',
      place: 'slash',
      visible: (ctx) => mayInsertShared(ctx, isOn),
      run: (ctx) => openSharedDialog(ctx.documentId, 'insert'),
    }),
    registerSpecDocumentAction({
      id: 'share-requirement',
      icon: Forward,
      labelKey: 'specs.shared.publish.action',
      placement: 'toolbar',
      place: 'menu',
      group: 'take',
      visible: (ctx) => maySharePlace(ctx, isOn),
      run: (ctx) => openSharedDialog(ctx.documentId, 'publish'),
    }),
  ]
  if (import.meta.hot)
    import.meta.hot.dispose(() => {
      for (const remove of removes) remove()
    })
}
