import React from 'react';
import { Loader2 } from 'lucide-react';

export type ButtonVariant = 'primary' | 'secondary' | 'outline' | 'ghost' | 'danger' | 'amber';
export type ButtonSize = 'xs' | 'sm' | 'md' | 'lg';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  icon?: React.ReactNode;
  iconRight?: React.ReactNode;
}

export const Button: React.FC<ButtonProps> = ({
  variant = 'primary',
  size = 'md',
  loading = false,
  icon,
  iconRight,
  children,
  className = '',
  disabled,
  ...props
}) => {
  const variantStyles: Record<ButtonVariant, string> = {
    primary:
      'bg-[#18181B] text-white hover:bg-[#27272A] active:bg-[#09090B] dark:bg-[#ECECEC] dark:text-[#171717] dark:hover:bg-white dark:active:bg-[#D4D4D4] border border-transparent',
    secondary:
      'bg-[#FAF7F2] text-[#18181B] hover:bg-[#F0EBE3] active:bg-[#EAE4DB] border border-[#EAE4DB]',
    outline:
      'bg-transparent text-[#18181B] hover:bg-[#FAF7F2] active:bg-[#F0EBE3] border border-[#EAE4DB]',
    ghost:
      'bg-transparent text-[#71717A] hover:text-[#18181B] hover:bg-[#FAF7F2] active:bg-[#F0EBE3]',
    danger:
      'bg-[#FEF2F2] text-[#DC2626] hover:bg-[#FEE2E2] active:bg-[#FECACA] border border-[#FECACA]',
    amber:
      'bg-[#FEF3C7] text-[#D97706] hover:bg-[#FDE68A] active:bg-[#FCD34D] border border-[#FDE68A] font-semibold',
  };

  const sizeStyles: Record<ButtonSize, string> = {
    xs: 'px-2.5 py-1 text-[11px] rounded-lg gap-1.5',
    sm: 'px-3 py-1.5 text-xs rounded-lg gap-1.5',
    md: 'px-4 py-2 text-xs font-semibold rounded-lg gap-2',
    lg: 'px-5 py-2.5 text-sm font-semibold rounded-xl gap-2.5',
  };

  return (
    <button
      {...props}
      disabled={disabled || loading}
      className={`inline-flex items-center justify-center font-sans transition-all duration-150 cursor-pointer select-none disabled:opacity-40 disabled:cursor-not-allowed hover:scale-[1.01] active:scale-[0.98] ${
        variantStyles[variant]
      } ${sizeStyles[size]} ${className}`}
    >
      {loading ? (
        <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
      ) : (
        icon && <span className="shrink-0">{icon}</span>
      )}
      {children && <span>{children}</span>}
      {!loading && iconRight && <span className="shrink-0">{iconRight}</span>}
    </button>
  );
};

export default Button;
