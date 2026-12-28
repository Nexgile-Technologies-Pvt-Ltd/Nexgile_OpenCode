import { AppWindow, Building2, Clock, Component, Database, Server, User, type LucideIcon } from 'lucide-react'
import type { DesignMapKind } from '@nexgile/platform-client'

/** The picture of each kind of box, in the tree and in the list. */
export const KIND_ICONS: Readonly<Record<DesignMapKind, LucideIcon>> = {
  person: User,
  application: AppWindow,
  service: Server,
  job: Clock,
  store: Database,
  outside: Building2,
  piece: Component,
}
