import * as React from "react"
import { cn } from "@/lib/utils"
import { Button, type ButtonProps } from "@/components/ui/button"
import { Spinner } from "@nexgile/ui"

/* =============================================================================
   ONBOARDING PRIMITIVES

   Shared components for consistent styling across all onboarding steps.
   These primitives make it easy to:
   - Change styles globally (one place to update)
   - Maintain consistent spacing and typography
   - Keep step components focused on their logic
============================================================================= */

// =============================================================================
// STEP ICON
// =============================================================================

export type StepIconVariant = 'primary' | 'success' | 'error' | 'loading' | 'none'

interface StepIconProps {
  /** The icon to display (should be a lucide-react icon or SVG) */
  children: React.ReactNode
  /** Visual variant - affects icon color */
  variant?: StepIconVariant
  className?: string
}

const iconVariantStyles: Record<StepIconVariant, { container: string; icon: string }> = {
  primary: {
    container: '',
    icon: 'text-foreground',
  },
  success: {
    container: '',
    icon: 'text-success',
  },
  error: {
    container: '',
    icon: 'text-destructive',
  },
  loading: {
    container: '',
    icon: 'text-foreground',
  },
  none: {
    container: '',
    icon: '',
  },
}

/**
 * StepIcon - Circular icon container for step headers
 *
 * Use at the top of centered step layouts to provide visual context.
 */
export function StepIcon({ children, variant = 'primary', className }: StepIconProps) {
  const styles = iconVariantStyles[variant]

  return (
    <div
      className={cn(
        "step-icon",
        "mb-6 flex size-16 items-center justify-center",
        styles.container,
        className
      )}
    >
      <div className={cn("size-8 [&>svg]:size-full", styles.icon)}>
        {children}
      </div>
    </div>
  )
}

// =============================================================================
// STEP HEADER
// =============================================================================

interface StepHeaderProps {
  /** The main title */
  title: string
  /** Optional description below the title */
  description?: React.ReactNode
  /** Whether to center the text (default: true) */
  centered?: boolean
  className?: string
}

/**
 * StepHeader - Title and description for steps
 *
 * Works for both centered layouts (with icon) and form layouts.
 */
export function StepHeader({
  title,
  description,
  centered = true,
  className
}: StepHeaderProps) {
  return (
    <div className={cn(centered && "text-center", className)}>
      {/* Display moment (spec §3): serif 30/36; the lede is reading copy */}
      <h1 className="step-title font-serif text-display text-foreground text-balance">
        {title}
      </h1>
      {description && (
        <p className={cn("step-description mt-2 text-copy text-secondary", centered && "mx-auto")}>
          {description}
        </p>
      )}
    </div>
  )
}

// =============================================================================
// STEP LAYOUT
// =============================================================================

interface StepFormLayoutProps {
  /** Icon to display at the top, wrapped in StepIcon (optional) */
  icon?: React.ReactNode
  /** Icon variant */
  iconVariant?: StepIconVariant
  /** Raw icon element to display without StepIcon wrapper (optional) */
  iconElement?: React.ReactNode
  /** Step title */
  title: string
  /** Step description */
  description?: React.ReactNode
  /** Action buttons at the bottom */
  actions?: React.ReactNode
  /** Form content */
  children?: React.ReactNode
  /** Whether children should grow to fill available space (for scrollable content) */
  grow?: boolean
  /** Whether to fill parent height without max-height limit */
  fillHeight?: boolean
  /**
   * A long form (an API-key provider such as Custom): the card stays inside the window instead of
   * scrolling the page. The title and actions keep their place; only the form scrolls, inside the
   * card, when the window is too short for it. Other steps keep the page's own flow.
   */
  fitWindow?: boolean
  className?: string
}

/**
 * StepFormLayout - Unified layout for onboarding steps
 *
 * One visual language for onboarding, login and reauth (spec §7.15): a paper card on the navigator
 * canvas (radius 16, elev-1) with the brand/status mark above it, a left-aligned serif title, a
 * copy lede, full-width content and the actions row. In narrow windows the card flattens onto the
 * canvas (no ring or shadow) so it reads as the page.
 */
/**
 * The steps are shown inline, in a page of their own (Settings → AI → Add Connection opens the
 * provider form under the connections list): no brand mark and no card, a plain title, the actions
 * at the end of the form.
 */
export const StepLayoutInlineContext = React.createContext(false)

export function StepFormLayout({
  icon,
  iconVariant = 'primary',
  iconElement,
  title,
  description,
  actions,
  children,
  grow = false,
  fillHeight = false,
  fitWindow = false,
  className
}: StepFormLayoutProps) {
  const inline = React.useContext(StepLayoutInlineContext)
  if (inline) {
    return (
      <div className={cn("w-full space-y-4", className)}>
        <div>
          <h3 className="text-label font-semibold text-foreground">{title}</h3>
          {description && <p className="mt-0.5 text-label-sm text-secondary">{description}</p>}
        </div>
        {children}
        {actions && (
          <div className="flex justify-end gap-2 [&>*]:flex-none">
            {actions}
          </div>
        )}
      </div>
    )
  }
  return (
    <div className={cn(
      "flex w-full max-w-[440px] flex-col items-center",
      grow && !fillHeight && "h-full max-h-[680px]",
      fillHeight && "h-full",
      // The window less the onboarding page's padding (OnboardingWizard: p-4 sm:p-8)
      fitWindow && "min-h-0 max-h-[calc(100dvh-var(--host-top-inset,0px)-2rem)] sm:max-h-[calc(100dvh-var(--host-top-inset,0px)-4rem)]",
      className
    )}>
      {iconElement && (
        <div className="mb-4 shrink-0">
          {iconElement}
        </div>
      )}
      {icon && !iconElement && (
        <StepIcon variant={iconVariant} className="mb-4">
          {icon}
        </StepIcon>
      )}

      <div className={cn(
        "flex w-full flex-col rounded-xl bg-paper shadow-elev-1 px-7 pt-7 pb-6",
        "max-sm:bg-transparent max-sm:shadow-none max-sm:px-1 max-sm:pt-2",
        (grow || fillHeight) && "flex-1 min-h-0",
        fitWindow && "min-h-0",
      )}>
        <div className="shrink-0">
          <StepHeader title={title} description={description} centered={false} />
        </div>

        {children && (
          <div className={cn(
            "mt-5 w-full",
            (grow || fillHeight) && "flex-1 min-h-0",
            // -mx-1 px-1 keeps the fields' focus rings clear of the scroll edge
            fitWindow && "-mx-1 w-auto min-h-0 overflow-y-auto px-1",
          )}>
            {children}
          </div>
        )}

        {/* The actions stay in view at the window's bottom while a tall form (a provider with
            several model pickers) scrolls under them, on the card's own surface. A fitWindow card
            keeps them below its scrolling form instead. */}
        {actions && (
          <StepActions
            variant="flex"
            className={fitWindow
              ? "mt-6 shrink-0"
              : "sticky bottom-0 z-10 -mx-7 mt-2 -mb-6 w-auto shrink-0 rounded-b-xl bg-paper px-7 pt-4 pb-6 max-sm:-mx-1 max-sm:bg-navigator max-sm:px-1"}
          >
            {actions}
          </StepActions>
        )}
      </div>
    </div>
  )
}

// =============================================================================
// STEP ACTIONS
// =============================================================================

interface StepActionsProps {
  children: React.ReactNode
  /** Layout variant: 'stack' for vertical, 'flex' for horizontal with flex-1 buttons */
  variant?: 'stack' | 'flex'
  className?: string
}

/**
 * StepActions - Container for action buttons
 *
 * - 'stack' variant: Vertical stack, used for centered layouts with multiple CTAs
 * - 'flex' variant: Horizontal with flex-1 buttons, used for Back/Continue patterns
 */
export function StepActions({ children, variant = 'stack', className }: StepActionsProps) {
  return (
    <div
      className={cn(
        "step-actions mt-8",
        variant === 'stack' && "flex flex-col gap-2",
        variant === 'flex' && "flex gap-2 justify-center",
        className
      )}
    >
      {children}
    </div>
  )
}

// =============================================================================
// BUTTON HELPERS
// =============================================================================

interface BackButtonProps extends Omit<ButtonProps, 'variant' | 'children'> {
  children?: React.ReactNode
}

/**
 * BackButton - Back/cancel is a ghost button (spec D5) — never heavier than the primary action
 */
export function BackButton({ children = 'Back', className, ...props }: BackButtonProps) {
  return (
    <Button variant="ghost" size="lg" className={cn("flex-1", className)} {...props}>
      {children}
    </Button>
  )
}

interface ContinueButtonProps extends Omit<ButtonProps, 'children'> {
  children?: React.ReactNode
  loading?: boolean
  loadingText?: string
}

/**
 * ContinueButton - The step's one primary action: solid accent (spec D5)
 */
export function ContinueButton({
  children = 'Continue',
  loading,
  loadingText = 'Loading...',
  className,
  disabled,
  ...props
}: ContinueButtonProps) {
  return (
    <Button variant="primary" size="lg" className={cn("flex-1", className)} disabled={disabled || loading} {...props}>
      {loading ? (
        <>
          <Spinner className="mr-2" />
          {loadingText}
        </>
      ) : (
        children
      )}
    </Button>
  )
}
