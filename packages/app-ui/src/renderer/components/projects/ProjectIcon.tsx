/**
 * A project's icon (PRJ-11) in its colour: the glyph chosen in Settings, else the
 * default project icon. Used by the sidebar, the Projects page, the project header and
 * search, so a project looks the same everywhere.
 */

import * as React from 'react'
import {
  BookOpen, Briefcase, Bug, Camera, ChartColumn, Cloud, Code, Cpu, Database, FileText, Flag, Flame, Folder,
  FolderKanban, Gamepad2, Gift, Globe, GraduationCap, Hammer, Heart, House, Image as ImageIcon, Key, Layers, Leaf, Lightbulb, Lock,
  Mail, Map as MapIcon, Megaphone, Music, Package, Palette, Puzzle, Rocket, Server, ShoppingCart, Smartphone, Sparkles,
  Star, Terminal, type LucideIcon,
} from 'lucide-react'
import type { ProjectIconId } from '@nexgile/shared/projects/icons'
import { cn } from '@/lib/utils'

export const PROJECT_ICONS: Record<ProjectIconId, LucideIcon> = {
  folder: Folder, code: Code, terminal: Terminal, globe: Globe, rocket: Rocket, book: BookOpen,
  briefcase: Briefcase, bug: Bug, camera: Camera, cloud: Cloud, cpu: Cpu, database: Database, file: FileText,
  flag: Flag, flame: Flame, gamepad: Gamepad2, gift: Gift, graduation: GraduationCap, hammer: Hammer,
  heart: Heart, house: House, image: ImageIcon, key: Key, layers: Layers, leaf: Leaf, lightbulb: Lightbulb,
  lock: Lock, mail: Mail, map: MapIcon, megaphone: Megaphone, music: Music, package: Package, palette: Palette,
  puzzle: Puzzle, server: Server, cart: ShoppingCart, phone: Smartphone, sparkles: Sparkles, star: Star,
  chart: ChartColumn,
}

export function projectIconComponent(icon: string | undefined | null): LucideIcon {
  return icon && Object.hasOwn(PROJECT_ICONS, icon) ? PROJECT_ICONS[icon as ProjectIconId] : FolderKanban
}

export function ProjectIcon({
  icon,
  color,
  className,
  fallbackColor = 'var(--text-secondary)',
}: {
  icon?: string | null
  color?: string | null
  className?: string
  /** Colour when the project has none; null keeps the inherited colour */
  fallbackColor?: string | null
}) {
  const Glyph = projectIconComponent(icon)
  const style = color ? { color } : fallbackColor ? { color: fallbackColor } : undefined
  return <Glyph className={cn('shrink-0', className)} style={style} aria-hidden="true" data-project-icon={icon || 'default'} />
}
