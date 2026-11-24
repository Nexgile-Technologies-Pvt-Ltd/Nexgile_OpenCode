/**
 * Inputs for app artifacts (ART-69, #311): buttons and the form controls of kit:ui.css (ART-77), each a
 * native element, so the keyboard, autofill and screen readers work as on any page. A control inside
 * a `Field` takes its id, its hint and error (`aria-describedby`) and its invalid state from it.
 */
import {
  forwardRef,
  isValidElement,
  useEffect,
  useId,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type LabelHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react'
import { cx, FieldContext, fieldProps, ids, useField } from './internal'

// ── Button ─────────────────────────────────────────────────────────────

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** `primary` for the one main action of a view; `soft`, `ghost` and `inverse` for the others. */
  variant?: 'default' | 'primary' | 'soft' | 'ghost' | 'inverse'
  size?: 'md' | 'sm'
  /** An icon before the words (a lucide-react icon). An icon-only button needs an `aria-label`. */
  icon?: ReactNode
  /** Shows a spinner, marks the button busy and ignores clicks. */
  loading?: boolean
}

/** A button. Its type is `button` unless set, so it never submits a form by accident. */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button({ variant = 'default', size, icon, loading, type = 'button', className, children, disabled, onClick, ...rest }, ref) {
  return (
    <button
      ref={ref}
      type={type}
      className={cx('ui-btn', variant !== 'default' && `ui-btn--${variant}`, size === 'sm' && 'ui-btn--sm', className)}
      disabled={disabled}
      aria-busy={loading || undefined}
      onClick={loading ? event => event.preventDefault() : onClick}
      {...rest}
    >
      {loading ? <span className="ui-spinner" aria-hidden="true" /> : icon}
      {children}
    </button>
  )
})

// ── Label and Field ────────────────────────────────────────────────────

export interface LabelProps extends LabelHTMLAttributes<HTMLLabelElement> {
  /** Adds the style's required mark after the words. */
  required?: boolean
}

/** The words that name a control. */
export function Label({ required, className, children, ...rest }: LabelProps) {
  return (
    <label className={cx('ui-label', className)} {...rest}>
      {children}
      {required ? (
        <span aria-hidden="true" style={{ color: 'var(--bad)' }}>
          {' *'}
        </span>
      ) : null}
    </label>
  )
}

export interface FieldProps {
  label: ReactNode
  /** A line under the control that helps fill it in. */
  hint?: ReactNode
  /** What is wrong with the value; set, the control is marked invalid and the message read out. */
  error?: ReactNode
  required?: boolean
  disabled?: boolean
  /** The control's id; one is made otherwise. */
  id?: string
  className?: string
  /** One control: `Input`, `Select`, `Textarea` or `Slider`. */
  children: ReactNode
}

/** A label, one control, a hint and an error message, wired together for screen readers. */
export function Field({ label, hint, error, required = false, disabled = false, id, className, children }: FieldProps) {
  const made = useId()
  // The control's own id, when the app gave it one, is the one the label points at
  const childId = isValidElement<{ id?: string }>(children) && typeof children.props.id === 'string' ? children.props.id : undefined
  const controlId = id ?? childId ?? `${made}-control`
  const hintId = hint !== undefined ? `${made}-hint` : undefined
  const errorId = `${made}-error`
  const invalid = error !== undefined && error !== null && error !== false && error !== ''
  return (
    <FieldContext.Provider value={{ id: controlId, describedBy: ids(hintId, invalid && errorId), invalid, required, disabled }}>
      <div className={cx('ui-field', required && 'ui-field--required', className)}>
        <label htmlFor={controlId}>{label}</label>
        {children}
        {hint !== undefined ? (
          <p className="ui-hint" id={hintId}>
            {hint}
          </p>
        ) : null}
        <p className="ui-error" id={errorId} aria-live="polite">
          {invalid ? error : null}
        </p>
      </div>
    </FieldContext.Provider>
  )
}

// ── Text inputs ────────────────────────────────────────────────────────

export interface InputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'prefix'> {
  /** Shown inside the box before the text: `$`, an icon. */
  prefix?: ReactNode
  /** Shown inside the box after the text: `%`, `kg`, `people`. */
  suffix?: ReactNode
  /** Marks the value wrong (a `Field` with an error does this). */
  invalid?: boolean
}

/** A text, number, email, date or search box. */
export const Input = forwardRef<HTMLInputElement, InputProps>(function Input({ prefix, suffix, invalid, className, id, required, disabled, type = 'text', ...rest }, ref) {
  const field = useField()
  const own = fieldProps(field, { id, 'aria-describedby': rest['aria-describedby'], required, disabled, invalid })
  const input = <input ref={ref} type={type} className={cx('ui-input', type === 'number' && 'ui-num', className)} {...rest} {...own} />
  if (prefix === undefined && suffix === undefined) return input
  return (
    <div className="ui-input-group">
      {prefix !== undefined ? (
        <span className="ui-input-addon" aria-hidden="true">
          {prefix}
        </span>
      ) : null}
      {input}
      {suffix !== undefined ? (
        <span className="ui-input-addon" aria-hidden="true">
          {suffix}
        </span>
      ) : null}
    </div>
  )
})

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  invalid?: boolean
}

/** A box for several lines of text. */
export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(function Textarea({ invalid, className, id, required, disabled, ...rest }, ref) {
  const own = fieldProps(useField(), { id, 'aria-describedby': rest['aria-describedby'], required, disabled, invalid })
  return <textarea ref={ref} className={cx('ui-textarea', className)} {...rest} {...own} />
})

/** One choice of a `Select` or a `RadioGroup`. */
export interface Option {
  value: string
  label: ReactNode
  disabled?: boolean
  /** A line under the choice (a `RadioGroup` only). */
  description?: ReactNode
}

export interface SelectProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'onChange'> {
  /** The choices; or write `<option>`s as children. */
  options?: Option[]
  /** A first choice with no value, shown until one is picked. */
  placeholder?: string
  invalid?: boolean
  onChange?: SelectHTMLAttributes<HTMLSelectElement>['onChange']
  /** The value picked. */
  onValueChange?: (value: string) => void
}

/** A list to pick one choice from, the browser's own (keyboard and screen readers included). */
export const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select({ options, placeholder, invalid, className, id, required, disabled, children, onChange, onValueChange, ...rest }, ref) {
  const own = fieldProps(useField(), { id, 'aria-describedby': rest['aria-describedby'], required, disabled, invalid })
  return (
    <select
      ref={ref}
      className={cx('ui-select', className)}
      onChange={event => {
        onChange?.(event)
        onValueChange?.(event.currentTarget.value)
      }}
      {...rest}
      {...own}
    >
      {placeholder !== undefined ? (
        <option value="" disabled={required}>
          {placeholder}
        </option>
      ) : null}
      {options?.map(option => (
        <option key={option.value} value={option.value} disabled={option.disabled}>
          {typeof option.label === 'string' ? option.label : String(option.value)}
        </option>
      ))}
      {children}
    </select>
  )
})

// ── Checkbox, switch, slider ───────────────────────────────────────────

export interface CheckboxProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'onChange'> {
  /** The words beside the box; the whole row is the target. */
  label?: ReactNode
  /** Neither on nor off: some of the items it stands for are checked. */
  indeterminate?: boolean
  onChange?: InputHTMLAttributes<HTMLInputElement>['onChange']
  onCheckedChange?: (checked: boolean) => void
}

/** A box to tick. Space ticks and unticks it. */
export const Checkbox = forwardRef<HTMLInputElement, CheckboxProps>(function Checkbox({ label, indeterminate, className, style, onChange, onCheckedChange, ...rest }, ref) {
  const own = useRef<HTMLInputElement | null>(null)
  useEffect(() => {
    if (own.current) own.current.indeterminate = Boolean(indeterminate)
  }, [indeterminate])
  return (
    <label className={cx('ui-checkbox', className)} style={style}>
      <input
        ref={element => {
          own.current = element
          if (typeof ref === 'function') ref(element)
          else if (ref) ref.current = element
        }}
        type="checkbox"
        aria-checked={indeterminate ? 'mixed' : undefined}
        onChange={event => {
          onChange?.(event)
          onCheckedChange?.(event.currentTarget.checked)
        }}
        {...rest}
      />
      {label}
    </label>
  )
})

export interface SwitchProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'onChange'> {
  label?: ReactNode
  onChange?: InputHTMLAttributes<HTMLInputElement>['onChange']
  onCheckedChange?: (checked: boolean) => void
}

/** On or off, applied at once (a setting). Space switches it. */
export const Switch = forwardRef<HTMLInputElement, SwitchProps>(function Switch({ label, className, style, onChange, onCheckedChange, ...rest }, ref) {
  return (
    <label className={cx('ui-switch', className)} style={style}>
      <input
        ref={ref}
        type="checkbox"
        role="switch"
        onChange={event => {
          onChange?.(event)
          onCheckedChange?.(event.currentTarget.checked)
        }}
        {...rest}
      />
      {label}
    </label>
  )
})

export interface SliderProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'value' | 'defaultValue' | 'onChange'> {
  value?: number
  defaultValue?: number
  min?: number
  max?: number
  step?: number
  onChange?: InputHTMLAttributes<HTMLInputElement>['onChange']
  onValueChange?: (value: number) => void
  /** How the value is read out: `$1,200 a month`. */
  valueText?: (value: number) => string
}

/** A number picked by dragging, or with the arrow keys, Page Up and Down, Home and End. */
export const Slider = forwardRef<HTMLInputElement, SliderProps>(function Slider({ value, defaultValue, min = 0, max = 100, step = 1, className, id, disabled, onChange, onValueChange, valueText, ...rest }, ref) {
  const own = fieldProps(useField(), { id, 'aria-describedby': rest['aria-describedby'], disabled })
  const [current, setCurrent] = useState(value ?? defaultValue ?? min)
  const shown = value ?? current
  return (
    <input
      ref={ref}
      type="range"
      className={cx('ui-range', className)}
      min={min}
      max={max}
      step={step}
      value={shown}
      aria-valuetext={valueText ? valueText(shown) : undefined}
      onChange={event => {
        const next = Number(event.currentTarget.value)
        if (value === undefined) setCurrent(next)
        onChange?.(event)
        onValueChange?.(next)
      }}
      {...rest}
      {...own}
      required={undefined}
    />
  )
})

// ── Radio group ────────────────────────────────────────────────────────

export interface RadioGroupProps {
  /** Names the group: the question the choices answer. */
  label: ReactNode
  options: Option[]
  value?: string
  defaultValue?: string
  onValueChange?: (value: string) => void
  /** The form name; one is made otherwise. */
  name?: string
  /** `horizontal` puts the choices side by side, wrapping. */
  orientation?: 'vertical' | 'horizontal'
  hint?: ReactNode
  error?: ReactNode
  required?: boolean
  disabled?: boolean
  className?: string
}

/** One choice of a few, all in view. Arrow keys move between the choices, as in any radio group. */
export function RadioGroup({ label, options, value, defaultValue, onValueChange, name, orientation = 'vertical', hint, error, required, disabled, className }: RadioGroupProps) {
  const made = useId()
  const [own, setOwn] = useState(defaultValue)
  const picked = value ?? own
  const invalid = error !== undefined && error !== null && error !== false && error !== ''
  return (
    <div
      className={cx('ui-field', required && 'ui-field--required', className)}
      role="radiogroup"
      aria-labelledby={`${made}-label`}
      aria-describedby={ids(hint !== undefined && `${made}-hint`, invalid && `${made}-error`)}
      aria-required={required || undefined}
      aria-invalid={invalid || undefined}
    >
      <span className="ui-label" id={`${made}-label`}>
        {label}
      </span>
      <div className={orientation === 'horizontal' ? 'ui-row' : 'ui-stack'} style={{ ['--gap' as string]: orientation === 'horizontal' ? 'var(--space-4)' : '0' }}>
        {options.map(option => (
          <label key={option.value} className="ui-radio">
            <input
              type="radio"
              name={name ?? made}
              value={option.value}
              checked={picked === option.value}
              disabled={disabled || option.disabled}
              required={required}
              onChange={() => {
                if (value === undefined) setOwn(option.value)
                onValueChange?.(option.value)
              }}
            />
            {option.description !== undefined ? (
              <span className="ui-stack" style={{ ['--gap' as string]: '0' }}>
                <span>{option.label}</span>
                <span className="ui-hint">{option.description}</span>
              </span>
            ) : (
              option.label
            )}
          </label>
        ))}
      </div>
      {hint !== undefined ? (
        <p className="ui-hint" id={`${made}-hint`}>
          {hint}
        </p>
      ) : null}
      <p className="ui-error" id={`${made}-error`} aria-live="polite">
        {invalid ? error : null}
      </p>
    </div>
  )
}
