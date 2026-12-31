import React from 'react';
import { Check } from 'lucide-react';

export interface CheckboxProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label?: string;
  description?: string;
  variant?: 'checkbox' | 'switch';
  disabled?: boolean;
  className?: string;
}

export const Checkbox: React.FC<CheckboxProps> = ({
  checked,
  onChange,
  label,
  description,
  variant = 'switch',
  disabled = false,
  className = '',
}) => {
  const handleClick = () => {
    if (!disabled) {
      onChange(!checked);
    }
  };

  return (
    <div
      onClick={handleClick}
      className={`flex items-start justify-between gap-3 select-none cursor-pointer transition-opacity ${
        disabled ? 'opacity-40 cursor-not-allowed' : ''
      } ${className}`}
    >
      {(label || description) && (
        <div className="flex-1 pr-2">
          {label && (
            <span className="text-xs font-semibold text-[#18181B] block leading-tight">
              {label}
            </span>
          )}
          {description && (
            <span className="text-[11px] text-[#71717A] block mt-0.5 leading-snug">
              {description}
            </span>
          )}
        </div>
      )}

      {/* Switch Toggle variant */}
      {variant === 'switch' && (
        <div
          className={`relative inline-flex h-5 w-9 shrink-0 rounded-full transition-colors duration-200 ease-in-out p-0.5 ${
            checked ? 'bg-[#D97706]' : 'bg-[#E5DFD5] dark:bg-[#3A3A3A]'
          }`}
        >
          <span
            className={`pointer-events-none inline-block h-4 w-4 rounded-full bg-white shadow-sm transform transition duration-200 ease-in-out ${
              checked ? 'translate-x-4' : 'translate-x-0'
            }`}
          />
        </div>
      )}

      {/* Checkbox Square variant */}
      {variant === 'checkbox' && (
        <div
          className={`w-4 h-4 rounded-md border flex items-center justify-center transition-all shrink-0 ${
            checked
              ? 'bg-[#D97706] border-[#D97706] text-white'
              : 'bg-[#FAF7F2] border-[#EAE4DB] hover:border-[#DDD6CB]'
          }`}
        >
          {checked && <Check className="w-3 h-3 stroke-[3]" />}
        </div>
      )}
    </div>
  );
};

export default Checkbox;
