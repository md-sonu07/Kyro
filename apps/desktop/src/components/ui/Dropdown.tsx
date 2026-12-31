import React, { useState, useRef, useEffect } from 'react';
import { ChevronDown, Check } from 'lucide-react';

export interface DropdownOption {
  value: string;
  label: string;
  description?: string;
  badge?: string;
  icon?: React.ReactNode;
  disabled?: boolean;
}

export interface DropdownProps {
  label?: string;
  value: string;
  onChange: (value: string) => void;
  options: DropdownOption[];
  placeholder?: string;
  icon?: React.ReactNode;
  size?: 'sm' | 'md' | 'lg';
  direction?: 'up' | 'down';
  disabled?: boolean;
  className?: string;
  helperText?: string;
}

export const Dropdown: React.FC<DropdownProps> = ({
  label,
  value,
  onChange,
  options,
  placeholder = 'Select an option...',
  icon,
  size = 'md',
  direction = 'down',
  disabled = false,
  className = '',
  helperText,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  const selectedOption = options.find((opt) => opt.value === value);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const sizeStyles = {
    sm: 'py-1.5 px-3 text-xs rounded-lg gap-2',
    md: 'py-2 px-3.5 text-xs font-semibold rounded-lg gap-2.5',
    lg: 'py-2.5 px-4 text-sm font-semibold rounded-xl gap-3',
  };

  return (
    <div className={`relative w-full space-y-1 font-sans ${className}`} ref={dropdownRef}>
      {label && (
        <label className="text-xs font-semibold text-[#3F3F46] block">
          {label}
        </label>
      )}

      {/* Trigger Button */}
      <button
        type="button"
        disabled={disabled}
        onClick={() => setIsOpen(!isOpen)}
        className={`w-full flex items-center justify-between bg-[#FAF7F2] text-[#18181B] border border-[#EAE4DB] hover:bg-[#F2ECE3] hover:border-[#DDD6CB] transition-all duration-150 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed focus:outline-none focus:ring-2 focus:ring-[#D97706]/20 ${
          sizeStyles[size]
        } ${isOpen ? 'bg-[#FFFFFF] ring-2 ring-[#D97706]/20 border-[#D97706]/50' : ''}`}
      >
        <div className="flex items-center gap-2 truncate pr-1">
          {icon && <span className="text-[#8E887F] shrink-0">{icon}</span>}
          {selectedOption?.icon && <span className="shrink-0">{selectedOption.icon}</span>}
          <span className="truncate">
            {selectedOption ? selectedOption.label : placeholder}
          </span>
          {selectedOption?.badge && (
            <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-[#F4EFEA] text-[#71717A] shrink-0 font-normal">
              {selectedOption.badge}
            </span>
          )}
        </div>

        <ChevronDown
          className={`w-3.5 h-3.5 text-[#8E887F] transition-transform duration-150 shrink-0 ${
            isOpen ? 'rotate-180 text-[#18181B]' : ''
          }`}
        />
      </button>

      {/* Dropdown Menu Popover */}
      {isOpen && (
        <div
          className={`absolute left-0 right-0 z-50 bg-[#FFFFFF] border border-[#EAE4DB] rounded-xl shadow-xl p-1 animate-in fade-in zoom-in-95 duration-100 max-h-64 overflow-y-auto ${
            direction === 'up' ? 'bottom-full mb-1.5' : 'top-full mt-1.5'
          }`}
        >
          {options.map((option) => {
            const isSelected = option.value === value;
            return (
              <button
                key={option.value}
                type="button"
                disabled={option.disabled}
                onClick={() => {
                  onChange(option.value);
                  setIsOpen(false);
                }}
                className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs transition-colors cursor-pointer text-left ${
                  isSelected
                    ? 'bg-[#FAF6F0] font-bold text-[#18181B]'
                    : 'text-[#3F3F46] hover:bg-[#FAF7F2] hover:text-[#18181B]'
                } ${option.disabled ? 'opacity-40 cursor-not-allowed' : ''}`}
              >
                <div className="flex items-center gap-2.5 overflow-hidden pr-2">
                  {option.icon && <span className="shrink-0">{option.icon}</span>}
                  <div className="flex flex-col overflow-hidden">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate">{option.label}</span>
                      {option.badge && (
                        <span className="text-[9px] font-mono px-1.5 py-0.2 rounded bg-[#F4EFEA] text-[#71717A] font-normal">
                          {option.badge}
                        </span>
                      )}
                    </div>
                    {option.description && (
                      <span className="text-[10px] text-[#8E887F] truncate font-normal mt-0.5">
                        {option.description}
                      </span>
                    )}
                  </div>
                </div>

                {isSelected && <Check className="w-3.5 h-3.5 text-[#D97706] shrink-0 ml-1.5" />}
              </button>
            );
          })}
        </div>
      )}

      {helperText && <p className="text-[11px] text-[#71717A]">{helperText}</p>}
    </div>
  );
};

export default Dropdown;
