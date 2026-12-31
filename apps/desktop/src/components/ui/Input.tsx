import React, { useState } from 'react';
import { Eye, EyeOff, X } from 'lucide-react';

export interface InputProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'size'> {
  label?: string;
  helperText?: string;
  error?: string;
  icon?: React.ReactNode;
  iconRight?: React.ReactNode;
  isPassword?: boolean;
  clearable?: boolean;
  onClear?: () => void;
  size?: 'sm' | 'md' | 'lg';
}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  (
    {
      label,
      helperText,
      error,
      icon,
      iconRight,
      isPassword = false,
      clearable = false,
      onClear,
      size = 'md',
      type = 'text',
      className = '',
      value,
      onChange,
      disabled,
      ...props
    },
    ref
  ) => {
    const [showPassword, setShowPassword] = useState(false);

    const inputType = isPassword ? (showPassword ? 'text' : 'password') : type;

    const sizeStyles = {
      sm: 'py-1.5 text-xs rounded-lg',
      md: 'py-2 text-xs rounded-lg',
      lg: 'py-2.5 text-sm rounded-xl',
    };

    const hasValue = value !== undefined && value !== null && String(value).length > 0;

    return (
      <div className="w-full space-y-1 font-sans">
        {label && (
          <label className="text-xs font-semibold text-[#3F3F46] flex items-center justify-between">
            <span>{label}</span>
          </label>
        )}

        <div className="relative flex items-center group">
          {icon && (
            <div className="absolute left-3 text-[#8E887F] pointer-events-none group-focus-within:text-[#D97706] transition-colors shrink-0">
              {icon}
            </div>
          )}

          <input
            ref={ref}
            type={inputType}
            value={value}
            onChange={onChange}
            disabled={disabled}
            className={`w-full bg-[#FAF7F2] text-[#18181B] border transition-all duration-150 placeholder-[#A1A1AA] disabled:opacity-50 disabled:cursor-not-allowed focus:outline-none focus:bg-[#FFFFFF] ${
              error
                ? 'border-[#EF4444] focus:ring-2 focus:ring-[#EF4444]/20'
                : 'border-[#EAE4DB] focus:border-[#D97706]/60 focus:ring-2 focus:ring-[#D97706]/15'
            } ${icon ? 'pl-9' : 'pl-3.5'} ${
              isPassword || (clearable && hasValue) || iconRight ? 'pr-9' : 'pr-3.5'
            } ${sizeStyles[size]} ${className}`}
            {...props}
          />

          {clearable && hasValue && !disabled && (
            <button
              type="button"
              tabIndex={-1}
              onClick={onClear}
              className="absolute right-2.5 text-[#A1A1AA] hover:text-[#18181B] p-0.5 rounded transition-colors cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}

          {isPassword && !disabled && (
            <button
              type="button"
              tabIndex={-1}
              onClick={() => setShowPassword(!showPassword)}
              className="absolute right-2.5 text-[#8E887F] hover:text-[#18181B] p-1 rounded-md transition-colors cursor-pointer"
            >
              {showPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
            </button>
          )}

          {!isPassword && !clearable && iconRight && (
            <div className="absolute right-3 text-[#8E887F] pointer-events-none shrink-0">
              {iconRight}
            </div>
          )}
        </div>

        {error ? (
          <p className="text-[11px] text-[#DC2626] font-medium">{error}</p>
        ) : helperText ? (
          <p className="text-[11px] text-[#71717A]">{helperText}</p>
        ) : null}
      </div>
    );
  }
);

Input.displayName = 'Input';

export default Input;
