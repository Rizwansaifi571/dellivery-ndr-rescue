'use client';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import type { BrandSettings, BrandView } from '@/src/brands';
import { ACTIONS, LANGUAGE_NAMES, TONES } from '@/src/console/labels';
import { Empty, Loading, Problem } from '@/app/_ui/States';
import { errorText, request } from '@/app/_ui/request';
import { clock, dayName } from '@/app/_ui/time';
import styles from './Brands.module.css';

type Data = { brands: BrandView[]; mayEdit: boolean };
const AGENT_ACTIONS = ['reattempt', 'address', 'prepaid', 'rto'] as const;

/** One brand at a time: what the agent may do for it, and who changed that. */
export function Brands() {
  const [data, setData] = useState<Data | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    setMessage(null);
    request<Data>('/api/console/brands').then(setData, (error) => setMessage({ text: errorText(error), bad: true }));
  }, []);
  useEffect(load, [load]);

  if (!data) return <main className={styles.page}><h1>Brand settings</h1>{message ? <Problem text={message.text} retry={load} /> : <Loading label="Loading the brands…" retry={load} className={styles.loading}><i className="skeleton" /><i className="skeleton" /></Loading>}</main>;
  const brand = data.brands.find((b) => b.brand === chosen) ?? data.brands[0];

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    if (!form.getAll('languages').length) return setMessage({ text: 'Choose at least one language.', bad: true });
    setBusy(true);
    setMessage(null);
    try {
      setData(await request<Data>('/api/console/brands', { brand: brand!.brand, tone: form.get('tone'), actions: form.getAll('actions'), languages: form.getAll('languages') }));
      setMessage({ text: 'Saved. It applies from the next message on.', bad: false });
    } catch (error) {
      setMessage({ text: errorText(error), bad: true });
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className={styles.page}>
      <h1>Brand settings</h1>
      <p className={styles.about}>What the agent may do for each brand. Anything that is switched off goes to a person, who can still do everything. Chats of the test hooks always use the default.</p>
      {!data.mayEdit && <p className="notice">You can look at the settings. Changing them needs the desk login.</p>}
      {!brand ? <Empty icon="sliders" title="No brand yet">Brands appear with their first failed delivery.</Empty> : (
        <div className={styles.columns}>
          <nav aria-label="Brands">
            <ul className={styles.list}>
              {data.brands.map((b) => (
                <li key={b.brand}>
                  <button type="button" aria-current={b === brand || undefined} onClick={() => { setChosen(b.brand); setMessage(null); }}>
                    {b.brand}<small>{summary(b)}</small>
                  </button>
                </li>
              ))}
            </ul>
          </nav>
          <section className={styles.panel} aria-labelledby="brand-name">
            <h2 id="brand-name">{brand.brand}</h2>
            <form key={`${brand.brand} ${brand.changes[0]?.id}`} onSubmit={save}>
              <fieldset disabled={!data.mayEdit || busy}>
                <legend>Tone</legend>
                {Object.entries(TONES).map(([value, [name, example]]) => (
                  <label key={value}><input type="radio" name="tone" value={value} defaultChecked={brand.tone === value} /><span>{name}<small>{example}</small></span></label>
                ))}
              </fieldset>
              <fieldset disabled={!data.mayEdit || busy}>
                <legend>The agent may</legend>
                {AGENT_ACTIONS.map((a) => (
                  <label key={a}><input type="checkbox" name="actions" value={a} defaultChecked={brand.actions.includes(a)} /><span>{ACTIONS[a]}</span></label>
                ))}
                <label><input type="checkbox" checked disabled readOnly /><span>Stop messages (STOP)<small>Always on. A customer can opt out from every brand.</small></span></label>
              </fieldset>
              <fieldset disabled={!data.mayEdit || busy}>
                <legend>Replies in</legend>
                {Object.entries(LANGUAGE_NAMES).map(([value, name]) => (
                  <label key={value}><input type="checkbox" name="languages" value={value} defaultChecked={brand.languages.includes(value as 'en')} /><span>{name}</span></label>
                ))}
                <p className={styles.hint}>The agent understands all four. In a language that is off, it answers in English, or in the first one that is on.</p>
              </fieldset>
              {message && <p className={`notice ${message.bad ? 'bad' : ''}`} role={message.bad ? 'alert' : 'status'}>{message.text}</p>}
              {data.mayEdit && <button className="button primary" disabled={busy}>{busy ? 'Saving…' : `Save for ${brand.brand}`}</button>}
            </form>
            <h3>Changes</h3>
            {!brand.changes.length ? <p className={styles.hint}>Nobody has changed this brand. It uses the default.</p> : (
              <ol className={styles.changes}>
                {brand.changes.map((c) => <li key={c.id}><small>{dayName(c.at)}, {clock(c.at)}, {c.by}</small>{whatChanged(c.before, c.after)}</li>)}
              </ol>
            )}
          </section>
        </div>
      )}
    </main>
  );
}

function summary(b: BrandView): string {
  const off = AGENT_ACTIONS.filter((a) => !b.actions.includes(a)).length;
  const parts = [b.tone === 'formal' && 'Formal', off > 0 && `${off} off`, b.languages.length < 4 && `${b.languages.length} of 4 languages`].filter(Boolean);
  return parts.join(', ') || 'Default';
}

function whatChanged(before: BrandSettings, after: BrandSettings): string {
  const difference = (what: 'actions' | 'languages', names: Record<string, string>) => {
    const [old, now]: string[][] = [before[what], after[what]];
    return [...now!.filter((x) => !old!.includes(x)).map((x) => `${names[x]} on`), ...old!.filter((x) => !now!.includes(x)).map((x) => `${names[x]} off`)];
  };
  const tone = before.tone === after.tone ? [] : [`Tone: ${after.tone}`];
  return [...tone, ...difference('actions', ACTIONS), ...difference('languages', LANGUAGE_NAMES)].join(', ');
}
