"use client";

import React from "react";

interface YearsMonthsFieldProps {
  years: string;
  months: string;
  onChange: (nextYears: string, nextMonths: string) => void;
  error?: string | null;
  autoFocus?: boolean;
  compact?: boolean;
}

/**
 * Dual whole-number Years + Months (0–11) editor used in report confirmation cards
 * and conflict custom entry so decimal-year misinterpretation is prevented everywhere.
 */
export function YearsMonthsField({
  years,
  months,
  onChange,
  error,
  autoFocus = false,
  compact = false,
}: YearsMonthsFieldProps) {
  const inputH = compact ? "h-[38px]" : "h-[44px]";
  const borderClass = error
    ? "border-2 border-[#D42E2B] ring-2 ring-[#D42E2B]/15"
    : "border-2 border-[#0EB28D] ring-2 ring-[#0EB28D]/20";

  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-2.5">
        <div className="relative w-[130px]">
          <input
            type="number"
            min={0}
            max={70}
            step={1}
            inputMode="numeric"
            aria-label="Years worked"
            value={years}
            placeholder="0"
            autoFocus={autoFocus}
            onChange={(e) => onChange(e.target.value, months)}
            className={`w-full ${inputH} pl-3 pr-14 bg-white ${borderClass} rounded-[8px] text-[15px] font-[600] text-[#062C55] focus:outline-none`}
          />
          <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[12px] font-[600] text-[#5A6B78]">
            years
          </span>
        </div>
        <div className="relative w-[142px]">
          <input
            type="number"
            min={0}
            max={11}
            step={1}
            inputMode="numeric"
            aria-label="Months worked (0 to 11)"
            value={months}
            placeholder="0"
            onChange={(e) => onChange(years, e.target.value)}
            className={`w-full ${inputH} pl-3 pr-16 bg-white ${borderClass} rounded-[8px] text-[15px] font-[600] text-[#062C55] focus:outline-none`}
          />
          <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[12px] font-[600] text-[#5A6B78]">
            months
          </span>
        </div>
      </div>
      {error && (
        <p role="alert" className="text-[12.5px] font-[700] text-[#A3231F]">
          {error}
        </p>
      )}
    </div>
  );
}
