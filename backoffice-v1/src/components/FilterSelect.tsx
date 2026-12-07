import { ChevronDown } from 'lucide-react';

interface FilterSelectProps {
  label: string;
  value: string;
  options: Array<{ value: string; label: string }>;
  onChange: (value: string) => void;
}

/** 조회 조건 패널의 '라벨 | 전체 ▾' 선택 상자 */
export function FilterSelect({ label, value, options, onChange }: FilterSelectProps) {
  return (
    <label className="filter-box filter-select">
      <span className="filter-label">{label}</span>
      <select value={value} onChange={(event) => onChange(event.target.value)}>
        <option value="">전체</option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      <ChevronDown size={16} className="filter-chevron" />
    </label>
  );
}
