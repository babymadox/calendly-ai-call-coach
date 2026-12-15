'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { listTimeZones, offsetLabel } from '@/lib/scheduling/timezone';

/** Searchable timezone switcher (combobox over the browser's IANA zone list). */
export default function TimezoneSelect({ value, onChange }: { value: string; onChange: (timeZone: string) => void }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const zones = useMemo(() => listTimeZones().map((zone) => ({ zone, label: zone.replace(/_/g, ' '), offset: offsetLabel(zone) })), []);
  const matches = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const list = needle
      ? zones.filter((z) => z.label.toLowerCase().includes(needle) || z.offset.toLowerCase().includes(needle))
      : zones;
    return list.slice(0, 80);
  }, [zones, query]);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    inputRef.current?.focus();
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  function choose(zone: string) {
    onChange(zone);
    setOpen(false);
    setQuery('');
  }

  function onKeyDown(event: React.KeyboardEvent) {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActive((i) => Math.min(i + 1, matches.length - 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive((i) => Math.max(i - 1, 0));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (matches[active]) choose(matches[active].zone);
    } else if (event.key === 'Escape') {
      setOpen(false);
    }
  }

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        className="btn w-full justify-between font-normal"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <span className="truncate">
          {value.replace(/_/g, ' ')} <span className="text-slate-500">({offsetLabel(value)})</span>
        </span>
        <span aria-hidden className="text-slate-400">
          ▾
        </span>
      </button>
      {open && (
        <div className="absolute z-20 mt-1 w-full min-w-[16rem] rounded-lg border border-slate-200 bg-white p-2 shadow-lg">
          <input
            ref={inputRef}
            className="input"
            placeholder="Search city or region…"
            aria-label="Search timezones"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
            }}
            onKeyDown={onKeyDown}
          />
          <ul role="listbox" className="mt-2 max-h-56 overflow-auto text-sm">
            {matches.map((z, index) => (
              <li key={z.zone} role="option" aria-selected={z.zone === value}>
                <button
                  type="button"
                  onClick={() => choose(z.zone)}
                  onMouseEnter={() => setActive(index)}
                  className={`flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left ${
                    index === active ? 'bg-brand-50' : ''
                  } ${z.zone === value ? 'font-semibold text-brand-700' : 'text-slate-700'}`}
                >
                  <span className="truncate">{z.label}</span>
                  <span className="ml-2 shrink-0 text-xs text-slate-500">{z.offset}</span>
                </button>
              </li>
            ))}
            {!matches.length && <li className="px-2 py-3 text-slate-500">No timezones match “{query}”.</li>}
          </ul>
        </div>
      )}
    </div>
  );
}
