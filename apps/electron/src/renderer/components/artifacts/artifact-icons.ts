import {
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
}

export function artifactTypeIcon(type: string): LucideIcon {
  return ARTIFACT_TYPE_ICONS[type] ?? LayoutDashboard
}
