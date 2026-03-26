import { forwardRef, useState, type InputHTMLAttributes, type ReactNode } from 'react'
import { cn } from '../../lib/utils'

interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  icon?: ReactNode
  passwordToggle?: boolean
}

const Input = forwardRef<HTMLInputElement, InputProps>(
  ({ className, icon, passwordToggle, type, ...props }, ref) => {
    const [showPassword, setShowPassword] = useState(false)
    const resolvedType = passwordToggle ? (showPassword ? 'text' : 'password') : type

    return (
      <div className="relative">
        {icon && (
          <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-white/30">
            {icon}
          </span>
        )}
        <input
          ref={ref}
          type={resolvedType}
          className={cn(
            'h-10 w-full rounded-lg border border-border-medium bg-dark-700 px-3 text-sm text-white',
            'placeholder:text-white/30',
            'focus:border-gold/50 focus:outline-none focus:ring-1 focus:ring-gold/30',
            'disabled:cursor-not-allowed disabled:opacity-50',
            'transition-colors',
            icon && 'pl-10',
            passwordToggle && 'pr-10',
            className
          )}
          {...props}
        />
        {passwordToggle && (
          <button
            type="button"
            onClick={() => setShowPassword((v) => !v)}
            className="absolute right-3 top-1/2 -translate-y-1/2 text-white/40 hover:text-white/70 transition-colors"
            tabIndex={-1}
          >
            {showPassword ? 'Hide' : 'Show'}
          </button>
        )}
      </div>
    )
  }
)

Input.displayName = 'Input'

export { Input }
export type { InputProps }
