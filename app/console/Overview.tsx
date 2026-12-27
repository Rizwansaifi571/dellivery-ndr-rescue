'use client';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useRef, useState } from 'react';
import type { Overview as Data } from '@/src/console/queries';
import { SOURCE_NAMES } from '@/src/console/labels';
import { Icon } from '@/app/_ui/Icon';
import { Paused } from '@/app/_ui/Paused';
import { RequestError, errorText, request } from '@/app/_ui/request';
import { usePolling } from '@/app/_ui/usePolling';
import { ConversationList } from './ConversationList';
import { Filters } from './Filters';
import { MetricsBar } from './MetricsBar';
import styles from './Overview.module.css';

/** The filters live in the address bar, so a filtered list can be bookmarked and the back button works. */
export function Overview() {
  const router = useRouter();
  const pathname = usePathname();
  const query = useSearchParams().toString();
  const [data, setData] = useState<Data | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const current = useRef(query);
  current.current = query;

  const { paused, resume } = usePolling(async () => {
    try {
      const fresh = await request<Data>(`/api/console/overview?${query}`);
      if (current.current !== query) return; // the filters changed while we were waiting
      setData(fresh);
      setProblem(null);
    } catch (error) {
      if (error instanceof RequestError && error.status === 401) return router.replace('/console/login');
      setProblem(errorText(error));
    }
  }, 5_000, query);

  const change = (changes: Record<string, string>) => {
    if (paused) resume();
    const next = new URLSearchParams(query);
    for (const [name, value] of Object.entries({ page: '', ...changes })) value ? next.set(name, value) : next.delete(name);
    router.replace(`${pathname}?${next}`, { scroll: false });
  };
  const params = Object.fromEntries(new URLSearchParams(query));
  const mix = Object.entries(data?.mix ?? {}).sort((a, b) => b[1]! - a[1]!);

  return (
    <main className={styles.page}>
      <h1 className="visually-hidden">Conversations</h1>
      {(paused || problem) && (
        <div className={styles.state}>
          {problem && <p className="notice bad" role="alert">{problem}{data && ' Showing the last data we have.'}</p>}
          {paused && <Paused resume={resume} />}
        </div>
      )}
      {(data || !problem) && <MetricsBar metrics={data?.metrics ?? null} />}
      {!data && !problem && !params.source && <p className={styles.mix}>&nbsp;</p>}
      {data && mix.length > 0 && !params.source && (
        <p className={styles.mix}>
          <Icon name="info" />
          <span>These numbers include {mix.map(([source, n]) => `${n} ${SOURCE_NAMES[source as keyof typeof SOURCE_NAMES].toLowerCase()}`).join(', ')} chats. Choose a source to see one alone. None of them are real customers.</span>
        </p>
      )}
      <Filters values={params} brands={data?.brands ?? []} change={change} />
      {(data || !problem) && <ConversationList data={data} page={Number(params.page ?? 1)} filtered={Object.keys(params).length > 0} change={change} />}
    </main>
  );
}
