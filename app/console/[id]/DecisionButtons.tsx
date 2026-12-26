'use client';
import { type FormEvent, useRef, useState } from 'react';
import type { ConsoleAction } from '@/src/console/actions';
import { LANGUAGE_NAMES, slotText } from '@/src/console/labels';
import type { Details } from '@/src/console/queries';
import { RequestError, errorText } from '@/app/_ui/request';
import styles from './DecisionButtons.module.css';

type Decision = Extract<ConsoleAction, { type: 'decide' }>['decision'];
type Kind = Decision['action'];
const TITLES: Record<Kind, [button: string, title: string, confirm: string]> = {
  reattempt: ['Book a slot', 'Book a new delivery slot', 'Book this slot'],
  address: ['Correct address', 'Correct the address', 'Save this address'],
  prepaid: ['Switch to prepaid', 'Switch this order to online payment?', 'Switch to prepaid'],
  rto: ['Confirm return', 'Send this parcel back to the brand?', 'Confirm the return'],
};

/** Each decision opens a dialog that says what will happen. The server checks everything again. */
export function DecisionButtons({ data, busy, decide }: { data: Details; busy: boolean; decide: (decision: Decision) => Promise<void> }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [kind, setKind] = useState<Kind>('reattempt');
  const [problem, setProblem] = useState<string | null>(null);

  const open = (next: Kind) => {
    setKind(next);
    setProblem(null);
    dialog.current?.showModal();
  };
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const field = (name: string) => String(form.get(name) ?? '');
    const [date = '', slot = ''] = field('slot').split(' ');
    const decision: Decision =
      kind === 'reattempt' ? { action: kind, date, slot: slot as 'morning' }
      : kind === 'address' ? { action: kind, line1: field('line1'), landmark: field('landmark'), pincode: field('pincode').trim() }
      : { action: kind };
    setProblem(null);
    try {
      await decide(decision);
      dialog.current?.close();
    } catch (error) {
      const other = error instanceof RequestError && error.details.suggestion;
      setProblem(errorText(error) + (other ? ` The next free slot is ${slotText(other)}.` : ''));
    }
  };

  const [, title, confirm] = TITLES[kind];
  return (
    <div className={styles.bar} role="group" aria-label="Decide for the customer">
      {(Object.keys(TITLES) as Kind[]).map((k) => <button key={k} type="button" className="button" disabled={busy} onClick={() => open(k)}>{TITLES[k][0]}</button>)}
      <dialog ref={dialog} className={styles.dialog} aria-labelledby="decision-title">
        <form key={kind} onSubmit={submit}>
          <h2 id="decision-title">{title}</h2>
          <p className={styles.about}>{data.awb}, {data.brand} {data.item}</p>
          {kind === 'reattempt' && (
            <label className="field">Day and time
              <select name="slot" required>{data.slots.map((s) => <option key={s.date + s.slot} value={`${s.date} ${s.slot}`}>{slotText(s)}</option>)}</select>
            </label>
          )}
          {kind === 'address' && (
            <>
              <label className="field">House number and street<input name="line1" required maxLength={200} autoComplete="off" /></label>
              <label className="field">Landmark (optional)<input name="landmark" maxLength={100} autoComplete="off" /></label>
              <label className="field">Pincode<input name="pincode" required inputMode="numeric" maxLength={10} autoComplete="off" /></label>
            </>
          )}
          {kind === 'prepaid' && <p>The delivery system sends the payment link to the customer.</p>}
          {kind === 'rto' && <p>The delivery is cancelled and the {data.item} goes back to {data.brand}. Do this only if the customer said so.</p>}
          <p className={styles.about}>This is written to the TMS under your name, and the customer gets a confirmation in {LANGUAGE_NAMES[data.language] ?? 'their language'}.</p>
          {problem && <p className="notice bad" role="alert">{problem}</p>}
          <div className={styles.actions}>
            <button type="button" className="button" onClick={() => dialog.current?.close()}>Cancel</button>
            <button className={`button ${kind === 'rto' ? 'danger' : 'primary'}`} disabled={busy}>{busy ? 'Writing to the TMS…' : confirm}</button>
          </div>
        </form>
      </dialog>
    </div>
  );
}
