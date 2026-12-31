/**
 * Settings Icons
 *
 * Shared Lucide icon mapping for settings pages. Used by both:
 * - AppMenu (logo dropdown settings submenu)
 * - SettingsNavigator (settings sidebar panel)
 */

import {
  Shapes,
  Bot,
  Activity,
  BadgeCheck,
  Blocks,
  Brain,
  Building2,
  FileCode2,
  FileSpreadsheet,
  GitFork,
  Globe,
  Keyboard,
  Palette,
  ScrollText,
  Puzzle,
  Server,
  Store,
  ShieldCheck,
  Sparkles,
  SquareTerminal,
  SwatchBook,
  Tag,
  ToggleRight,
  UserCircle,
  Zap,
  PackageOpen,
  Webhook,
} from 'lucide-react'
import type { SettingsSubpage } from '../../../shared/types'

type IconProps = { className?: string }

export const ThreadsSettingsIcon = ({ className }: IconProps) => <GitFork className={className} />
export const MemoryIcon = ({ className }: IconProps) => <Brain className={className} />
export const AppSettingsIcon = ({ className }: IconProps) => <ToggleRight className={className} />
export const AiSettingsIcon = ({ className }: IconProps) => <Sparkles className={className} />
export const AppearanceIcon = ({ className }: IconProps) => <Palette className={className} />
export const BrowserSettingsIcon = ({ className }: IconProps) => <Globe className={className} />
export const EditorSettingsIcon = ({ className }: IconProps) => <FileCode2 className={className} />
export const ExtensionsSettingsIcon = ({ className }: IconProps) => <Blocks className={className} />
export const InputIcon = ({ className }: IconProps) => <Keyboard className={className} />
export const WorkspaceIcon = ({ className }: IconProps) => <Building2 className={className} />
export const PermissionsIcon = ({ className }: IconProps) => <ShieldCheck className={className} />
export const LabelsIcon = ({ className }: IconProps) => <Tag className={className} />
export const PluginsIcon = ({ className }: IconProps) => <Puzzle className={className} />
export const SlashCommandsIcon = ({ className }: IconProps) => <SquareTerminal className={className} />
export const SkillsIcon = ({ className }: IconProps) => <Zap className={className} />
export const ModesIcon = ({ className }: IconProps) => <Shapes className={className} />
export const AgentsIcon = ({ className }: IconProps) => <Bot className={className} />
export const BringSetupIcon = ({ className }: IconProps) => <PackageOpen className={className} />
export const HooksSettingsIcon = ({ className }: IconProps) => <Webhook className={className} />
export const DirectoryIcon = ({ className }: IconProps) => <Store className={className} />
export const McpMarketplaceIcon = ({ className }: IconProps) => <Server className={className} />
export const SkillsMarketplaceIcon = ({ className }: IconProps) => <Store className={className} />
export const ShortcutsIcon = ({ className }: IconProps) => <Keyboard className={className} />
export const PreferencesIcon = ({ className }: IconProps) => <UserCircle className={className} />
export const ArtifactsSettingsIcon = ({ className }: IconProps) => <SwatchBook className={className} />
export const OfficeSettingsIcon = ({ className }: IconProps) => <FileSpreadsheet className={className} />
export const EnterpriseSettingsIcon = ({ className }: IconProps) => <Activity className={className} />
export const OutputIcon = ({ className }: IconProps) => <ScrollText className={className} />
export const AccountSettingsIcon = ({ className }: IconProps) => <BadgeCheck className={className} />

/**
 * Map of settings subpage IDs to their icon components.
 * Used by both AppMenu and SettingsNavigator for consistent icons.
 */
export const SETTINGS_ICONS: Record<SettingsSubpage, React.ComponentType<IconProps>> = {
  app: AppSettingsIcon,
  ai: AiSettingsIcon,
  appearance: AppearanceIcon,
  browser: BrowserSettingsIcon,
  input: InputIcon,
  editor: EditorSettingsIcon,
  extensions: ExtensionsSettingsIcon,
  workspace: WorkspaceIcon,
  permissions: PermissionsIcon,
  labels: LabelsIcon,
  modes: ModesIcon,
  agents: AgentsIcon,
  hooks: HooksSettingsIcon,
  'bring-setup': BringSetupIcon,
  skills: SkillsIcon,
  'slash-commands': SlashCommandsIcon,
  plugins: PluginsIcon,
  directory: DirectoryIcon,
  mcp: McpMarketplaceIcon,
  'mcp-marketplace': McpMarketplaceIcon,
  'skills-marketplace': SkillsMarketplaceIcon,
  shortcuts: ShortcutsIcon,
  output: OutputIcon,
  preferences: PreferencesIcon,
  enterprise: EnterpriseSettingsIcon,
  account: AccountSettingsIcon,
  memory: MemoryIcon,
  threads: ThreadsSettingsIcon,
  office: OfficeSettingsIcon,
  artifacts: ArtifactsSettingsIcon,
}
