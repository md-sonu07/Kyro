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
    <div className={`w-full space-y-1 font-sans ${className}`} ref={dropdownRef}>
      {label && (
        <label className="text-xs font-semibold text-[#3F3F46] dark:text-[#D4D4D4] block">
          {label}
        </label>
      )}

      {/* Trigger + Popover share a tight relative wrapper so tall grid siblings never add a vertical gap */}
      <div className="relative">
        <button
          type="button"
          disabled={disabled}
          onClick={() => setIsOpen(!isOpen)}
          className={`w-full flex items-center justify-between bg-[#FAF7F2] dark:bg-[#242424] text-[#18181B] dark:text-[#ECECEC] border border-[#EAE4DB] dark:border-[#333333] hover:bg-[#F2ECE3] dark:hover:bg-[#2B2B2B] hover:border-[#DDD6CB] dark:hover:border-[#404040] transition-all duration-150 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed focus:outline-none focus:ring-2 focus:ring-[#18181B]/10 dark:focus:ring-white/10 ${
            sizeStyles[size]
          } ${isOpen ? 'bg-[#FFFFFF] dark:bg-[#262626] border-[#D6CEC2] dark:border-[#4A4A4A]' : ''}`}
        >
          <div className="flex items-center gap-2 truncate pr-1">
            {icon && <span className="text-[#8E887F] shrink-0">{icon}</span>}
            {selectedOption?.icon && <span className="shrink-0">{selectedOption.icon}</span>}
            <span className="truncate">
              {selectedOption ? selectedOption.label : placeholder}
            </span>
            {selectedOption?.badge && (
              <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-[#F4EFEA] dark:bg-[#2E2E2E] text-[#71717A] dark:text-[#A3A3A3] shrink-0 font-normal">
                {selectedOption.badge}
              </span>
            )}
          </div>

          <ChevronDown
            className={`w-3.5 h-3.5 text-[#8E887F] transition-transform duration-150 shrink-0 ${
              isOpen ? 'rotate-180 text-[#18181B] dark:text-[#ECECEC]' : ''
            }`}
          />
        </button>

        {/* Dropdown Menu Popover */}
        {isOpen && (
          <div
            className={`absolute left-0 right-0 z-50 bg-[#FFFFFF] dark:bg-[#212121] border border-[#EAE4DB] dark:border-[#2E2E2E] rounded-xl shadow-xl dark:shadow-none p-1.5 space-y-0.5 animate-in fade-in zoom-in-95 duration-100 max-h-64 overflow-y-auto no-scrollbar ${
              direction === 'up' ? 'bottom-full mb-1' : 'top-full mt-1'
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
                      ? 'bg-[#FAF6F0] dark:bg-[#2E2E2E] font-semibold text-[#18181B] dark:text-[#ECECEC]'
                      : 'text-[#3F3F46] dark:text-[#D4D4D4] hover:bg-[#FAF7F2] dark:hover:bg-[#2A2A2A] hover:text-[#18181B] dark:hover:text-[#ECECEC]'
                  } ${option.disabled ? 'opacity-40 cursor-not-allowed' : ''}`}
                >
                  <div className="flex items-center gap-2.5 overflow-hidden pr-2">
                    {option.icon && <span className="shrink-0">{option.icon}</span>}
                    <div className="flex flex-col overflow-hidden">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate">{option.label}</span>
                        {option.badge && (
                          <span className="text-[9px] font-mono px-1.5 py-0.2 rounded bg-[#F4EFEA] dark:bg-[#2A2A2A] text-[#71717A] dark:text-[#A3A3A3] font-normal">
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
      </div>

      {helperText && <p className="text-[11px] text-[#71717A] dark:text-[#A3A3A3]">{helperText}</p>}
    </div>
  );
};

export default Dropdown;
