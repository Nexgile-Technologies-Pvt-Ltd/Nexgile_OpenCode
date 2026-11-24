import {
  AppWindow,
  BarChart3,
  Code2,
  FileText,
  Globe,
  LayoutDashboard,
  Network,
  Palette,
  PenTool,
  Presentation,
  Shapes,
  Sheet,
  type LucideIcon,
} from 'lucide-react'

/** The icon each artifact type shows in the viewer header, cards and the gallery. */
export const ARTIFACT_TYPE_ICONS: Record<string, LucideIcon> = {
  doc: FileText,
  code: Code2,
  html: Globe,
  svg: Shapes,
  mermaid: Network,
  slides: Presentation,
  design: Palette,
  sheet: Sheet,
  data: BarChart3,
  whiteboard: PenTool,
  app: AppWindow,
}

export function artifactTypeIcon(type: string): LucideIcon {
  return ARTIFACT_TYPE_ICONS[type] ?? LayoutDashboard
}

/**
 * The chart token (ART-12 `--art-chart-N`) that tints each type's icon well on cards: a colour per
 * type, from the artifact palette, so it holds in light and dark.
 */
const ARTIFACT_TYPE_TINT: Record<string, number> = {
  doc: 1,
  code: 2,
  html: 3,
  svg: 4,
  mermaid: 5,
  slides: 6,
  design: 7,
  sheet: 8,
  data: 2,
  whiteboard: 4,
  app: 6,
}

/** The `--art-chart-N` variable that tints `type`'s icon well. */
export function artifactTypeTint(type: string): string {
  return `var(--art-chart-${ARTIFACT_TYPE_TINT[type] ?? 1})`
}
