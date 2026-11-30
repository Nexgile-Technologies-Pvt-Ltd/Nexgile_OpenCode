/**
 * Nexgile UI for apps 1.0.0: the types of `@nexgile/ui` (kit:app/nexgile-ui.mjs) for app artifacts.
 * Written by scripts/artifact-kit-app.ts from packages/ui/src/artifact-app-ui: do not edit by hand.
 */
import type { ButtonHTMLAttributes, HTMLAttributes, InputHTMLAttributes, LabelHTMLAttributes, ReactElement, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from 'react';

// ── layout ────────────────────────────────────────────────────────────

/**
 * Layout for app artifacts (ART-69, #311): the page width, sections, grids, stacks and rows of
 * kit:ui.css. Every gap is a spacing step of the design style (1 to 9) or a CSS length.
 */
/** A spacing step of the style, 1 (smallest) to 9, or a CSS length such as `"12px"`. */
export type Space = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | (string & {});
export interface ContainerProps extends HTMLAttributes<HTMLDivElement> {
    /** `narrow` (760 px) for reading, `wide` (1400 px) for dashboards; 1200 px otherwise. */
    size?: 'narrow' | 'wide';
}
/** The page's width, centred, with the side margins of the style (16 px on a phone). */
export declare function Container({ size, className, ...rest }: ContainerProps): import("react/jsx-runtime").JSX.Element;
export interface SectionProps extends Omit<HTMLAttributes<HTMLElement>, 'title'> {
    /** `alt` on the well colour, `accent` on the accent colour. */
    tone?: 'alt' | 'accent';
    /** Less room above and below. */
    tight?: boolean;
    /** A small line above the title. */
    eyebrow?: ReactNode;
    title?: ReactNode;
    description?: ReactNode;
    /** Centre the heading. */
    center?: boolean;
    /** Buttons or a badge beside the heading (below it when centred), as `Card`'s `actions`. */
    actions?: ReactNode;
    /** The width of what is inside, as `Container`'s; `full` for edge to edge (no side margins). */
    width?: 'default' | 'narrow' | 'wide' | 'full';
}
/**
 * A band of the page with room above and below, an optional heading, and its content at the page's
 * width. `actions` sit at the right of the heading, wrapping below it on a narrow screen; with
 * `center` they go under the heading, centred.
 */
export declare function Section({ tone, tight, eyebrow, title, description, center, actions, width, className, children, ...rest }: SectionProps): import("react/jsx-runtime").JSX.Element;
export interface GridProps extends HTMLAttributes<HTMLDivElement> {
    /** A fixed number of columns: 2 at most under 900 px, 1 under 560 px. */
    cols?: number;
    /** Instead of `cols`: as many columns as fit, each at least this wide (px or a CSS length). */
    min?: number | string;
    gap?: Space;
}
/** Columns that fold on narrow screens. */
export declare function Grid({ cols, min, gap, className, style, ...rest }: GridProps): import("react/jsx-runtime").JSX.Element;
export interface StackProps extends HTMLAttributes<HTMLDivElement> {
    gap?: Space;
}
/** Children one under another. */
export declare function Stack({ gap, className, style, ...rest }: StackProps): import("react/jsx-runtime").JSX.Element;
export interface RowProps extends HTMLAttributes<HTMLDivElement> {
    gap?: Space;
    /** `between` pushes the first and last child to the ends. */
    justify?: 'between';
}
/** Children side by side, wrapping when there is no room. */
export declare function Row({ gap, justify, className, style, ...rest }: RowProps): import("react/jsx-runtime").JSX.Element;

// ── content ───────────────────────────────────────────────────────────

/**
 * Content for app artifacts (ART-69, #311): cards, KPIs, badges, callouts, tables, tabs, accordions,
 * progress bars, avatars and empty states, drawn with the classes of kit:ui.css so the design style
 * sets every colour, font and radius.
 */
/** The tones of badges, callouts, notices, progress bars and toasts. */
export type Tone = 'accent' | 'good' | 'warn' | 'bad' | 'neutral';
export interface CardProps extends Omit<HTMLAttributes<HTMLElement>, 'title'> {
    variant?: 'raised' | 'flat' | 'tinted' | 'well' | 'glass' | 'accent' | 'hero';
    title?: ReactNode;
    description?: ReactNode;
    /** Buttons or a badge at the right of the title. */
    actions?: ReactNode;
    /** The element: `section` or `article` when the card is a part of the page with its own heading. */
    as?: 'div' | 'section' | 'article';
}
/** A surface for one thing: a title, its content and its actions. */
export declare function Card({ variant, title, description, actions, as: Tag, className, children, ...rest }: CardProps): import("react/jsx-runtime").JSX.Element;
export interface KpiProps extends HTMLAttributes<HTMLDivElement> {
    label: ReactNode;
    value: ReactNode;
    /** Written small after the value: `%`, `ms`, `users`. */
    unit?: ReactNode;
    /** The change, as written: `+12%`. */
    delta?: ReactNode;
    /** The arrow before the change. */
    trend?: 'up' | 'down';
    /** Whether the change is good or bad news (up is not always good). */
    deltaTone?: 'good' | 'bad';
    /** A line under the value: `vs last month`. */
    foot?: ReactNode;
    /** An icon before the label (a lucide-react icon). */
    icon?: ReactNode;
    variant?: 'accent' | 'tinted' | 'bar';
}
/** One figure with its label, and how it changed. */
export declare function Kpi({ label, value, unit, delta, trend, deltaTone, foot, icon, variant, className, ...rest }: KpiProps): import("react/jsx-runtime").JSX.Element;
export interface KpisProps extends HTMLAttributes<HTMLDivElement> {
    /** The narrowest a KPI gets before the row folds (px); 220 by default. */
    min?: number;
}
/** A row of KPIs that folds on narrow screens. */
export declare function Kpis({ min, className, style, ...rest }: KpisProps): import("react/jsx-runtime").JSX.Element;
export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
    tone?: Tone;
    /** A dot before the words, for a status. */
    dot?: boolean;
    outline?: boolean;
}
/** A short status or label. */
export declare function Badge({ tone, dot, outline, className, ...rest }: BadgeProps): import("react/jsx-runtime").JSX.Element;
export interface CalloutProps extends Omit<HTMLAttributes<HTMLDivElement>, 'title'> {
    tone?: Tone;
    title?: ReactNode;
    icon?: ReactNode;
}
/** A note set apart from the text: a tip, a caveat, a finding. */
export declare function Callout({ tone, title, icon, className, children, ...rest }: CalloutProps): import("react/jsx-runtime").JSX.Element;
/** One column of a `Table`. */
export interface TableColumn<Row> {
    /** The row's field this column shows (and sorts by). */
    key: string;
    header: ReactNode;
    /** `right` for numbers: right-aligned, tabular figures. */
    align?: 'left' | 'right';
    /** A header button sorts the rows by this column. */
    sortable?: boolean;
    /** What the cell shows; the field's value otherwise. */
    render?: (row: Row, index: number) => ReactNode;
    /** What the column sorts by, when the cell shows something else (a date, a status). */
    sortValue?: (row: Row) => string | number;
}
export interface TableProps<Row> extends Omit<HTMLAttributes<HTMLDivElement>, 'children'> {
    columns: TableColumn<Row>[];
    rows: Row[];
    /** Each row's key; its index otherwise. */
    rowKey?: (row: Row, index: number) => string | number;
    /** Says what the table holds, for screen readers (shown above it unless `captionHidden`). */
    caption?: ReactNode;
    captionHidden?: boolean;
    zebra?: boolean;
    compact?: boolean;
    /** Shown in place of the rows when there are none. */
    empty?: ReactNode;
    /** The column and order the rows start sorted by. */
    defaultSort?: {
        key: string;
        direction: 'ascending' | 'descending';
    };
    onSortChange?: (sort: {
        key: string;
        direction: 'ascending' | 'descending';
    } | null) => void;
}
/** Rows and columns, with headers that sort and a box that scrolls sideways on narrow screens. */
export declare function Table<Row>({ columns, rows, rowKey, caption, captionHidden, zebra, compact, empty, defaultSort, onSortChange, className, ...rest }: TableProps<Row>): import("react/jsx-runtime").JSX.Element;
/** One tab of `Tabs`. */
export interface TabItem {
    value: string;
    label: ReactNode;
    content: ReactNode;
    icon?: ReactNode;
    disabled?: boolean;
}
export interface TabsProps extends Omit<HTMLAttributes<HTMLDivElement>, 'onChange' | 'defaultValue'> {
    items: TabItem[];
    /** The selected tab, when the app keeps it; with `onValueChange`. */
    value?: string;
    /** The tab selected at first; the first one otherwise. */
    defaultValue?: string;
    onValueChange?: (value: string) => void;
    /** Names the tab list for screen readers. */
    label?: string;
}
/**
 * Views of one place, one shown at a time. Arrow keys move between tabs (and select them), Home and
 * End go to the first and last; only the selected tab is in the Tab order.
 */
export declare function Tabs({ items, value, defaultValue, onValueChange, label, className, ...rest }: TabsProps): import("react/jsx-runtime").JSX.Element;
/** One part of an `Accordion`. */
export interface AccordionItem {
    value?: string;
    title: ReactNode;
    content: ReactNode;
}
export interface AccordionProps extends HTMLAttributes<HTMLDivElement> {
    items: AccordionItem[];
    /** `single` closes the others when one opens; several may be open otherwise. */
    type?: 'single' | 'multiple';
    /** The parts open at first, by value (or index as a string). */
    defaultOpen?: string[];
}
/** Parts that open and close: questions and answers, details. Each title is a button (Enter or Space). */
export declare function Accordion({ items, type, defaultOpen, className, ...rest }: AccordionProps): import("react/jsx-runtime").JSX.Element;
export interface ProgressProps extends HTMLAttributes<HTMLDivElement> {
    value: number;
    /** 100 by default. */
    max?: number;
    tone?: Tone;
    /** Names the bar for screen readers: `Storage used`. */
    label: string;
    /** How the value is read out: `3 of 5 steps`. */
    valueText?: string;
}
/** How far along something is. */
export declare function Progress({ value, max, tone, label, valueText, className, style, ...rest }: ProgressProps): import("react/jsx-runtime").JSX.Element;
export interface AvatarProps extends HTMLAttributes<HTMLSpanElement> {
    /** The person's name: their initials are drawn, and the name read out. */
    name: string;
    /** A picture (a data: URL; nothing is fetched from the network). */
    src?: string;
    /** Width and height in px; 36 by default. */
    size?: number;
}
/** A person: their picture or initials. */
export declare function Avatar({ name, src, size, className, style, ...rest }: AvatarProps): import("react/jsx-runtime").JSX.Element;
export interface AvatarGroupProps extends HTMLAttributes<HTMLDivElement> {
    /** Names the group for screen readers: `Assigned to`. */
    label?: string;
}
/** Avatars that overlap, for the people on something. */
export declare function AvatarGroup({ label, className, ...rest }: AvatarGroupProps): import("react/jsx-runtime").JSX.Element;
export interface EmptyStateProps extends Omit<HTMLAttributes<HTMLDivElement>, 'title'> {
    /** An icon (a lucide-react icon), drawn in a tile. */
    icon?: ReactNode;
    title: ReactNode;
    description?: ReactNode;
    /** The one thing to do next: a button. */
    action?: ReactNode;
}
/** What shows where there is nothing yet: what is missing, why, and what to do. */
export declare function EmptyState({ icon, title, description, action, className, ...rest }: EmptyStateProps): import("react/jsx-runtime").JSX.Element;

// ── inputs ────────────────────────────────────────────────────────────

/**
 * Inputs for app artifacts (ART-69, #311): buttons and the form controls of kit:ui.css (ART-77), each a
 * native element, so the keyboard, autofill and screen readers work as on any page. A control inside
 * a `Field` takes its id, its hint and error (`aria-describedby`) and its invalid state from it.
 */
export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
    /** `primary` for the one main action of a view; `soft`, `ghost` and `inverse` for the others. */
    variant?: 'default' | 'primary' | 'soft' | 'ghost' | 'inverse';
    size?: 'md' | 'sm';
    /** An icon before the words (a lucide-react icon). An icon-only button needs an `aria-label`. */
    icon?: ReactNode;
    /** Shows a spinner, marks the button busy and ignores clicks. */
    loading?: boolean;
}
/** A button. Its type is `button` unless set, so it never submits a form by accident. */
export declare const Button: import("react").ForwardRefExoticComponent<ButtonProps & import("react").RefAttributes<HTMLButtonElement>>;
export interface LabelProps extends LabelHTMLAttributes<HTMLLabelElement> {
    /** Adds the style's required mark after the words. */
    required?: boolean;
}
/** The words that name a control. */
export declare function Label({ required, className, children, ...rest }: LabelProps): import("react/jsx-runtime").JSX.Element;
export interface FieldProps {
    label: ReactNode;
    /** A line under the control that helps fill it in. */
    hint?: ReactNode;
    /** What is wrong with the value; set, the control is marked invalid and the message read out. */
    error?: ReactNode;
    required?: boolean;
    disabled?: boolean;
    /** The control's id; one is made otherwise. */
    id?: string;
    className?: string;
    /** One control: `Input`, `Select`, `Textarea` or `Slider`. */
    children: ReactNode;
}
/** A label, one control, a hint and an error message, wired together for screen readers. */
export declare function Field({ label, hint, error, required, disabled, id, className, children }: FieldProps): import("react/jsx-runtime").JSX.Element;
export interface InputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'prefix'> {
    /** Shown inside the box before the text: `$`, an icon. */
    prefix?: ReactNode;
    /** Shown inside the box after the text: `%`, `kg`, `people`. */
    suffix?: ReactNode;
    /** Marks the value wrong (a `Field` with an error does this). */
    invalid?: boolean;
}
/** A text, number, email, date or search box. */
export declare const Input: import("react").ForwardRefExoticComponent<InputProps & import("react").RefAttributes<HTMLInputElement>>;
export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
    invalid?: boolean;
}
/** A box for several lines of text. */
export declare const Textarea: import("react").ForwardRefExoticComponent<TextareaProps & import("react").RefAttributes<HTMLTextAreaElement>>;
/** One choice of a `Select` or a `RadioGroup`. */
export interface Option {
    value: string;
    label: ReactNode;
    disabled?: boolean;
    /** A line under the choice (a `RadioGroup` only). */
    description?: ReactNode;
}
export interface SelectProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'onChange'> {
    /** The choices; or write `<option>`s as children. */
    options?: Option[];
    /** A first choice with no value, shown until one is picked. */
    placeholder?: string;
    invalid?: boolean;
    onChange?: SelectHTMLAttributes<HTMLSelectElement>['onChange'];
    /** The value picked. */
    onValueChange?: (value: string) => void;
}
/** A list to pick one choice from, the browser's own (keyboard and screen readers included). */
export declare const Select: import("react").ForwardRefExoticComponent<SelectProps & import("react").RefAttributes<HTMLSelectElement>>;
export interface CheckboxProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'onChange'> {
    /** The words beside the box; the whole row is the target. */
    label?: ReactNode;
    /** Neither on nor off: some of the items it stands for are checked. */
    indeterminate?: boolean;
    onChange?: InputHTMLAttributes<HTMLInputElement>['onChange'];
    onCheckedChange?: (checked: boolean) => void;
}
/** A box to tick. Space ticks and unticks it. */
export declare const Checkbox: import("react").ForwardRefExoticComponent<CheckboxProps & import("react").RefAttributes<HTMLInputElement>>;
export interface SwitchProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'onChange'> {
    label?: ReactNode;
    onChange?: InputHTMLAttributes<HTMLInputElement>['onChange'];
    onCheckedChange?: (checked: boolean) => void;
}
/** On or off, applied at once (a setting). Space switches it. */
export declare const Switch: import("react").ForwardRefExoticComponent<SwitchProps & import("react").RefAttributes<HTMLInputElement>>;
export interface SliderProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'value' | 'defaultValue' | 'onChange'> {
    value?: number;
    defaultValue?: number;
    min?: number;
    max?: number;
    step?: number;
    onChange?: InputHTMLAttributes<HTMLInputElement>['onChange'];
    onValueChange?: (value: number) => void;
    /** How the value is read out: `$1,200 a month`. */
    valueText?: (value: number) => string;
}
/** A number picked by dragging, or with the arrow keys, Page Up and Down, Home and End. */
export declare const Slider: import("react").ForwardRefExoticComponent<SliderProps & import("react").RefAttributes<HTMLInputElement>>;
export interface RadioGroupProps {
    /** Names the group: the question the choices answer. */
    label: ReactNode;
    options: Option[];
    value?: string;
    defaultValue?: string;
    onValueChange?: (value: string) => void;
    /** The form name; one is made otherwise. */
    name?: string;
    /** `horizontal` puts the choices side by side, wrapping. */
    orientation?: 'vertical' | 'horizontal';
    hint?: ReactNode;
    error?: ReactNode;
    required?: boolean;
    disabled?: boolean;
    className?: string;
}
/** One choice of a few, all in view. Arrow keys move between the choices, as in any radio group. */
export declare function RadioGroup({ label, options, value, defaultValue, onValueChange, name, orientation, hint, error, required, disabled, className }: RadioGroupProps): import("react/jsx-runtime").JSX.Element;

// ── overlays ──────────────────────────────────────────────────────────

/**
 * Overlays for app artifacts (ART-69, #311): a modal dialog, a popover and a tooltip, written as plain
 * React over the classes of kit:ui.css. None uses a browser dialog (`alert`, `confirm` and `prompt` are
 * forbidden by the page contract). The modal is a `<dialog>` opened with `showModal()`, so the browser
 * keeps focus inside it and puts the rest of the page out of reach; focus goes back to where it was.
 */
/** Content that may close the overlay it is in: a node, or a function given `close`. */
export type OverlayContent = ReactNode | ((close: () => void) => ReactNode);
export interface DialogProps {
    /** Open, when the app keeps the state; with `onOpenChange`. */
    open?: boolean;
    defaultOpen?: boolean;
    onOpenChange?: (open: boolean) => void;
    /** A button that opens the dialog. */
    trigger?: ReactElement;
    title: ReactNode;
    description?: ReactNode;
    children?: OverlayContent;
    /** Buttons at the foot, the main one last; a function is given `close`. */
    footer?: OverlayContent;
    /** The words of the close button, read out; `Close` by default. */
    closeLabel?: string;
    /** 420, 560 (default) or 720 px wide at most. */
    size?: 'sm' | 'md' | 'lg';
    className?: string;
}
/**
 * A modal dialog: Escape, the close button and a click outside it close it, Tab stays inside it, and
 * focus returns to what opened it.
 */
export declare function Dialog({ open, defaultOpen, onOpenChange, trigger, title, description, children, footer, closeLabel, size, className }: DialogProps): import("react/jsx-runtime").JSX.Element;
export interface PopoverProps {
    /** The button that opens and closes it. */
    trigger: ReactElement;
    children: OverlayContent;
    /** Names the popover for screen readers. */
    label?: string;
    /** Which edge of the trigger it lines up with; `start` by default. */
    align?: 'start' | 'end';
    open?: boolean;
    defaultOpen?: boolean;
    onOpenChange?: (open: boolean) => void;
    /** Its width (px); it fits its content otherwise, up to 320 px. */
    width?: number;
    className?: string;
}
/**
 * A small panel beside a button: filters, a date, a few settings. Focus moves into it when it opens;
 * Escape closes it and returns focus to the button, as does a click outside or Tab past its end. It
 * is drawn over the page (in `document.body`), so a box that clips or scrolls never cuts it.
 */
export declare function Popover({ trigger, children, label, align, open, defaultOpen, onOpenChange, width, className }: PopoverProps): import("react/jsx-runtime").JSX.Element;
export interface TooltipProps {
    /** A few words that explain the trigger. */
    content: ReactNode;
    /** One focusable element: a button, a link. */
    children: ReactElement;
    /** Where the tip lines up: centred over the trigger, or from its `start` or `end` edge. */
    align?: 'center' | 'start' | 'end';
    className?: string;
}
/** A short explanation shown on hover and on keyboard focus; Escape hides it. Never the only way to learn something. */
export declare function Tooltip({ content, children, align, className }: TooltipProps): import("react/jsx-runtime").JSX.Element;

// ── toast ─────────────────────────────────────────────────────────────

/**
 * Toasts for app artifacts (ART-69, #311): a short message about what just happened (saved, sent,
 * could not save), in a polite live region at the foot of the window, never a browser dialog.
 *
 * `toast("Saved", { tone: "good" })` from anywhere: a `<Toaster />` the app renders shows it, or one
 * is added to the page the first time a toast is asked for. Nothing runs when the module loads.
 */
export interface ToastOptions {
    tone?: Tone;
    /** A bold line before the message. */
    title?: ReactNode;
    /** How long it stays, in ms; 6000 by default, and until closed for `bad` (an error must be read). 0 keeps it. */
    duration?: number;
}
/** Closes a toast. */
export declare function dismissToast(id: number): void;
/** Shows a toast; returns its id, for `dismissToast`. */
export declare function toast(message: ReactNode, options?: ToastOptions): number;
/** `toast` and `dismissToast`, for components that prefer a hook. */
export declare function useToast(): {
    toast: typeof toast;
    dismiss: typeof dismissToast;
};
export interface ToasterProps {
    /** In the page's flow (a panel's foot) instead of fixed at the foot of the window. */
    inline?: boolean;
    /** The words of each toast's close button, read out; `Dismiss` by default. */
    closeLabel?: string;
    className?: string;
}
/** Where toasts show. Render one, near the root of the app; without it, one is added when needed. */
export declare function Toaster({ inline, closeLabel, className }: ToasterProps): import("react/jsx-runtime").JSX.Element;

// ── charts ────────────────────────────────────────────────────────────

/**
 * Charts for app artifacts (ART-69, #311): line, bar, area and pie charts over Recharts (kit:app/
 * recharts.mjs), coloured by the design style. Series take `--chart-1` … `--chart-8` in turn, the grid
 * and axes `--rule` and `--ink-muted`, so a chart follows the style and the light or dark theme with no
 * colour of its own. Hovering, or the arrow keys once the chart has focus, shows each point's values.
 * A table of the same numbers is in the page for screen readers.
 */
/** One series of a chart: the field it reads, its name in the legend and tip, and a colour if not the style's next. */
export interface ChartSeries {
    key: string;
    label?: string;
    /** A CSS colour; the style's chart colours in turn otherwise. Prefer those: they follow the theme. */
    color?: string;
}
/** What every chart takes. */
export interface ChartBaseProps {
    /** Says what the chart shows, for screen readers: `Monthly revenue, 2025`. */
    label: string;
    /** A line under the chart: the source, the unit. */
    caption?: ReactNode;
    /** Height in px; 280 by default. */
    height?: number;
    /** The key of colours under the chart; shown when there is more than one series (or slice). */
    legend?: boolean;
    /** How values are written in the tip, the axis and the table: `v => "$" + v`. */
    valueFormat?: (value: number) => string;
    className?: string;
}
export interface CartesianChartProps<Row> extends ChartBaseProps {
    data: Row[];
    /** The field along the horizontal axis: a month, a name. */
    x: keyof Row & string;
    /** The fields drawn, each a series. */
    series: Array<ChartSeries | (keyof Row & string)>;
    /** How the x values are written. */
    xFormat?: (value: unknown) => string;
    /** Lines of the grid behind the series; on by default. */
    grid?: boolean;
}
export interface LineChartProps<Row> extends CartesianChartProps<Row> {
    /** A dot on every point (a few points); off by default. */
    dots?: boolean;
}
export interface BarChartProps<Row> extends CartesianChartProps<Row> {
    /** Series stacked in one bar instead of side by side. */
    stacked?: boolean;
    /** `vertical` lays the bars along the vertical axis, for long names. */
    layout?: 'horizontal' | 'vertical';
}
export interface AreaChartProps<Row> extends CartesianChartProps<Row> {
    stacked?: boolean;
}
export interface PieChartProps<Row> extends ChartBaseProps {
    data: Row[];
    /** The field naming each slice. */
    nameKey: keyof Row & string;
    /** The field with each slice's value. */
    valueKey: keyof Row & string;
    /** A ring instead of a full pie. */
    donut?: boolean;
}
/** A line per series over a category or time axis: a trend. */
export declare function LineChart<Row>({ dots, ...props }: LineChartProps<Row>): import("react/jsx-runtime").JSX.Element;
/** A bar per category, a bar per series in each (or stacked): a comparison. */
export declare function BarChart<Row>({ stacked, layout, ...props }: BarChartProps<Row>): import("react/jsx-runtime").JSX.Element;
/** Filled lines: a volume over time, or parts of a whole over time when stacked. */
export declare function AreaChart<Row>({ stacked, ...props }: AreaChartProps<Row>): import("react/jsx-runtime").JSX.Element;
/** Slices of a whole; keep to a few (eight colours, then they repeat). */
export declare function PieChart<Row>({ data, nameKey, valueKey, donut, label, caption, height, legend, valueFormat, className }: PieChartProps<Row>): import("react/jsx-runtime").JSX.Element;
