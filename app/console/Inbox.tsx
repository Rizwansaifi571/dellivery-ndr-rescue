'use client';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { Details, Overview } from '@/src/console/queries';
import { Icon } from '@/app/_ui/Icon';
import { Paused } from '@/app/_ui/Paused';
import { Empty, Problem } from '@/app/_ui/States';
import { RequestError, errorText, request } from '@/app/_ui/request';
import { usePolling } from '@/app/_ui/usePolling';
import { Conversation } from './Conversation';
import { AwbSearch, FilterButton, FilterChips } from './Filters';
import { ConversationList, Tabs } from './ConversationList';
import styles from './Inbox.module.css';
import { MoreMetrics, Numbers } from './Numbers';

const WIDE = '(min-width: 600px)';
const useWide = () => useSyncExternalStore(
  (changed) => {
    const media = matchMedia(WIDE);
    media.addEventListener('change', changed);
    return () => media.removeEventListener('change', changed);
  },
  () => matchMedia(WIDE).matches,
  () => false,
);

/**
 * The list on the left, one chat on the right. The open chat, the tab and the filters all live in the address, so every view can
 * be linked and the back button works. The address changes without asking the server for a page, so a click opens a chat at once.
 */
export function Inbox() {
  const router = useRouter();
  const pathname = usePathname();
  const wide = useWide();
  const opened = pathname.startsWith('/console/') ? pathname.slice('/console/'.length) : null;
  const { metrics: panel, ...filters } = Object.fromEntries(useSearchParams());
  const query = new URLSearchParams(filters).toString();
  const [data, setData] = useState<Overview | null>(null);
  const [loaded, setLoaded] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  /** The chat beside the list while the address names none. */
  const [picked, setPicked] = useState<string | null>(null);
  const cache = useRef(new Map<string, Details>());
  const current = useRef(query);
  current.current = query;

  const { paused, resume, refresh } = usePolling(async () => {
    // "Needs a person" keeps the server's own order: the longest wait first.
    const order = filters.needs ? '' : '&sort=newest';
    try {
      const fresh = await request<Overview>(`/api/console/overview?${query}${order}&tabs=1`);
      if (current.current !== query) return; // the filters changed while we were waiting
      setData(fresh);
      setLoaded(query);
      setProblem(null);
    } catch (error) {
      if (error instanceof RequestError && error.status === 401) return router.replace('/console/login');
      if (current.current === query) setProblem(errorText(error));
    }
  }, 5_000, query);

  const address = (id: string | null, search = query) => `/console${id ? `/${id}` : ''}${search && `?${search}`}`;
  const open = (id: string | null) => history.pushState(null, '', address(id));
  const change = (changes: Record<string, string>) => {
    if (paused) resume();
    const next = new URLSearchParams(query);
    for (const [name, value] of Object.entries({ page: '', ...changes })) value ? next.set(name, value) : next.delete(name);
    history.replaceState(null, '', address(opened, next.toString()));
  };
  const showMetrics = (on: boolean) => history.replaceState(null, '', address(opened, new URLSearchParams({ ...filters, ...(on && { metrics: '1' }) }).toString()));

  const first = data?.rows[0]?.id ?? null;
  useEffect(() => {
    if (opened) setPicked(opened);
    else setPicked((old) => old ?? first);
  }, [opened, first]);
  const shown = opened ?? (wide ? picked : null);
  const selected = shown && (cache.current.get(shown)?.id ?? shown); // a link from a demo has another id for the same chat

  const back = () => {
    open(null);
    requestAnimationFrame(() => rowLinks().find((a) => a.dataset.row === selected)?.focus());
  };
  useKeys(back, Boolean(shown));

  return (
    <main className={styles.page} data-chat={Boolean(opened)}>
      <div className={styles.top}>
        <h1>Inbox</h1>
        <span className={styles.sandbox}>Sandbox data</span>
        {paused && <Paused resume={resume} />}
        <Sync />
      </div>
      <Numbers metrics={data?.metrics ?? null} more={() => showMetrics(true)} />
      <MoreMetrics open={panel === '1'} close={() => showMetrics(false)} metrics={data?.metrics ?? null} mix={data?.mix ?? {}} />

      <section className={styles.list} aria-label="Conversations">
        <Tabs values={filters} counts={data?.tabs} change={change} />
        <div className={styles.search} role="search" aria-label="Find conversations">
          <AwbSearch value={filters.awb ?? ''} change={change} />
          <FilterButton values={filters} brands={data?.brands ?? []} change={change} />
        </div>
        <FilterChips values={filters} change={change} />
        {problem && data && <p className={`notice bad ${styles.problem}`} role="alert">{problem} You see the last data we have. <button type="button" className="button" onClick={() => void refresh()}>Try again</button></p>}
        {problem && !data
          ? <Problem text={problem} retry={() => void refresh()} />
          : <ConversationList data={data} stale={loaded !== query} selected={selected} values={filters} open={open} href={address} change={change} retry={() => void refresh()} />}
      </section>

      <section className={styles.chat} aria-label="Selected conversation">
        {shown
          ? <Conversation key={shown} id={shown} cache={cache.current} back={back} changed={() => void refresh()} />
          : data && <Empty icon="chat" title="No chat is open">Choose one from the list to read it.</Empty>}
      </section>
    </main>
  );
}

function Sync() {
  const [note, setNote] = useState('');
  const sync = async () => {
    setNote('Starting…');
    try {
      await request('/api/console/sync', {});
      setNote('Sync started. New failed deliveries arrive within 3 minutes.');
    } catch (error) {
      setNote(errorText(error));
    }
  };
  return (
    <>
      <p className={styles.note} role="status">{note}</p>
      <button type="button" className="button" onClick={sync}><Icon name="refresh" /> Sync</button>
    </>
  );
}

const rowLinks = () => [...document.querySelectorAll<HTMLAnchorElement>('a[data-row]')];

/** J and K or the arrows move through the list, Enter opens (it is a link), T takes over, Escape goes back. */
function useKeys(back: () => void, open: boolean) {
  const latest = useRef({ back, open });
  latest.current = { back, open };
  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      if (event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented) return;
      if (target.closest('input, textarea, select, [contenteditable]') || document.querySelector('dialog[open], :popover-open')) return;
      const key = event.key.toLowerCase();
      if (key === 'escape' && latest.current.open) return latest.current.back();
      if (key === 't') return document.querySelector<HTMLButtonElement>('[data-take-over]:not(:disabled)')?.click();
      // The arrows still scroll a chat or a panel that has the focus.
      const arrow = (target === document.body || target.closest('a[data-row]')) && { arrowdown: 1, arrowup: -1 }[key];
      const step = { j: 1, k: -1 }[key] ?? arrow;
      if (!step) return;
      const rows = rowLinks();
      const from = rows.indexOf(document.activeElement as HTMLAnchorElement);
      const next = from < 0 ? Math.max(0, rows.findIndex((a) => a.getAttribute('aria-current'))) : from + step;
      event.preventDefault();
      rows[Math.min(rows.length - 1, Math.max(0, next))]?.focus();
    };
    window.addEventListener('keydown', press);
    return () => window.removeEventListener('keydown', press);
  }, []);
}
