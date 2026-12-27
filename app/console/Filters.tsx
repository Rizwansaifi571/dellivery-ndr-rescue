'use client';
import { useEffect, useState } from 'react';
import { LANGUAGE_NAMES, REASONS, SOURCE_NAMES, STATUSES } from '@/src/console/labels';
import { Icon } from '@/app/_ui/Icon';
import styles from './Filters.module.css';

interface Props {
  values: Record<string, string>;
  brands: string[];
  change: (changes: Record<string, string>) => void;
}

export function Filters({ values, brands, change }: Props) {
  const [open, setOpen] = useState(false);
  const select = (name: string, label: string, all: string, options: Record<string, string>) => (
    <label className={styles.filter}>
      <span className="visually-hidden">{label}</span>
      <select name={name} className="control" data-on={Boolean(values[name])} value={values[name] ?? ''} onChange={(e) => change({ [name]: e.target.value })}>
        <option value="">{all}</option>
        {Object.entries(options).map(([value, text]) => <option key={value} value={value}>{text}</option>)}
      </select>
    </label>
  );
  const active = Object.keys(values).filter((name) => name !== 'page').length;
  const hidden = Object.keys(values).filter((name) => !['page', 'awb', 'needs'].includes(name)).length;
  return (
    <div className={`${styles.bar} ${styles.first}`} role="search" aria-label="Filter conversations">
      <AwbSearch value={values.awb ?? ''} change={change} />
      <label className={styles.check}>
        <input name="needs" type="checkbox" checked={values.needs === '1'} onChange={(e) => change({ needs: e.target.checked ? '1' : '' })} /> Needs a person
      </label>
      <button type="button" className={`button ${styles.toggle}`} aria-expanded={open} onClick={() => setOpen(!open)}>Filters{hidden > 0 && ` (${hidden})`}</button>
      <div className={styles.filters} data-open={open}>
        {select('source', 'Source', 'All sources', SOURCE_NAMES)}
        {select('period', 'Period', 'All time', { today: 'Today', week: 'Last 7 days' })}
        {select('status', 'Status', 'Any status', STATUSES)}
        {select('reason', 'Reason', 'Any reason', REASONS)}
        {select('brand', 'Brand', 'Any brand', Object.fromEntries(brands.map((b) => [b, b])))}
        {select('language', 'Language', 'Any language', LANGUAGE_NAMES)}
      </div>
      {active > 0 && <button type="button" className={styles.clear} onClick={() => change(Object.fromEntries(Object.keys(values).map((n) => [n, ''])))}>Clear all</button>}
    </div>
  );
}

/** Searches shortly after the last key, not on every one. */
function AwbSearch({ value, change }: { value: string; change: Props['change'] }) {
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
