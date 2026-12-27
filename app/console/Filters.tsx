'use client';
import { useEffect, useRef, useState } from 'react';
import { LANGUAGE_NAMES, REASONS, SOURCE_NAMES, STATUSES } from '@/src/console/labels';
import { Icon } from '@/app/_ui/Icon';
import styles from './Filters.module.css';

interface Props {
  values: Record<string, string>;
  change: (changes: Record<string, string>) => void;
}

const { talking: _talking, resolved: _resolved, ...OTHER_STATUSES } = STATUSES; // these two are tabs
const NAMES: Record<string, Record<string, string>> = {
  source: SOURCE_NAMES, period: { today: 'Today', week: 'Last 7 days' }, status: OTHER_STATUSES, reason: REASONS, language: LANGUAGE_NAMES,
};
const active = (values: Props['values']) => ['source', 'period', 'status', 'reason', 'brand', 'language'].filter((name) => values[name] && (name === 'brand' || NAMES[name]![values[name]]));

export function FilterButton({ values, brands, change }: Props & { brands: string[] }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => { if (!box.current?.contains(event.target as Node)) setOpen(false); };
    window.addEventListener('pointerdown', outside);
    return () => window.removeEventListener('pointerdown', outside);
  }, [open]);
  const select = (name: string, label: string, all: string, options: Record<string, string>) => (
    <label className={styles.field}>
      <span>{label}</span>
      <select name={name} className="control" value={options[values[name] ?? ''] ? values[name] : ''} onChange={(e) => change({ [name]: e.target.value, ...(name === 'status' && { needs: '' }) })}>
        <option value="">{all}</option>
        {Object.entries(options).map(([value, text]) => <option key={value} value={value}>{text}</option>)}
      </select>
    </label>
  );
  const count = active(values).length;
  return (
    <div ref={box} className={styles.filter} onKeyDown={(e) => { if (e.key === 'Escape' && open) { e.preventDefault(); setOpen(false); box.current?.querySelector('button')?.focus(); } }}>
      <button type="button" className="button" aria-expanded={open} onClick={() => setOpen(!open)}><Icon name="filter" /> Filter{count > 0 && <b className={styles.count}>{count}</b>}</button>
      {open && (
        <div className={styles.panel} role="group" aria-label="Filters">
          {select('source', 'Source', 'All sources', SOURCE_NAMES)}
          {select('period', 'Period', 'All time', NAMES.period!)}
          {select('status', 'Other status', 'Any status', OTHER_STATUSES)}
          {select('reason', 'Reason', 'Any reason', REASONS)}
          {select('brand', 'Brand', 'Any brand', Object.fromEntries(brands.map((b) => [b, b])))}
          {select('language', 'Language', 'Any language', LANGUAGE_NAMES)}
          <button type="button" className="button" onClick={() => setOpen(false)}>Done</button>
        </div>
      )}
    </div>
  );
}

/** What is filtered now. Each chip removes itself. */
export function FilterChips({ values, change }: Props) {
  const names = active(values);
  if (!names.length) return null;
  return (
    <div className={styles.chips}>
      {names.map((name) => {
        const text = name === 'brand' ? values[name] : NAMES[name]![values[name]!];
        return <button key={name} type="button" onClick={() => change({ [name]: '' })} aria-label={`Remove filter: ${text}`}>{text} <Icon name="close" size={14} /></button>;
      })}
    </div>
  );
}

/** Searches shortly after the last key, not on every one. */
export function AwbSearch({ value, change }: { value: string; change: Props['change'] }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  useEffect(() => {
    if (text.trim() === value) return;
    const timer = setTimeout(() => change({ awb: text.trim() }), 400);
    return () => clearTimeout(timer);
  }, [text]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <label className={styles.search}>
      <span className="visually-hidden">AWB</span>
      <Icon name="search" />
      <input name="awb" className="control" type="search" value={text} maxLength={40} placeholder="Search AWB" onChange={(e) => setText(e.target.value)} />
    </label>
  );
}
