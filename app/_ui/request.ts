/** A failed request. `code` is the short error name from our API, or "offline". */
export class RequestError extends Error {
  constructor(public code: string, public status: number, public details: Record<string, any> = {}) {
    super(code);
  }
}

/** Calls our own API and returns the JSON, or throws a RequestError. */
export async function request<T>(url: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    // Reading takes well under a second, so an answer that is this late never comes. Writing may wait for the TMS, so it has no limit here.
    response = await fetch(url, body === undefined ? { cache: 'no-store', signal: AbortSignal.timeout(25_000) } : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  } catch {
    throw new RequestError('offline', 0);
  }
  const json = await response.json().catch(() => ({}));
  if (!response.ok) throw new RequestError(json.error ?? 'internal_error', response.status, json);
  return json;
}

const MESSAGES: Record<string, string> = {
  offline: 'No connection. Check your internet and try again.',
  tms_unavailable: 'The delivery system did not answer. Please try again.',
  busy: 'The agent is answering right now. Try again in a moment.',
  login_needed: 'Your session has ended. Please log in again.',
  too_many_messages: 'Too many messages in one minute. Please wait a little.',
  call_not_possible: 'This call is not possible now. A call is only for a customer who did not answer the reminder.',
  too_many_calls: 'Too many calls this hour. Please try again later.',
  too_many_demos_by_you: 'You have started many demos this hour. Please go on with one of them, or look at the console.',
  too_many_refreshes: 'Read often enough this minute. Please wait a little.',
  too_many_demos: 'Many demos were started this hour. Please try again later, or look at the console.',
  too_many_syncs: 'Synced often enough this hour. The scheduler does it by itself during the day.',
  sync_is_running: 'A sync is already running.',
  too_many_tries: 'Too many tries. Please wait 10 minutes.',
  wrong_password: 'That password is not right.',
  demo_is_off: 'Demo access is switched off.',
  demo_may_not_change: 'Demo access can change only demo and simulated chats.',
  demo_may_not_edit_brands: 'Demo access can only look at brand settings.',
  not_taken_over: 'Take over the chat first.',
  opted_out: 'The customer opted out. We may not write to them or change this delivery.',
  closed: 'A newer chat has replaced this one.',
  SUNDAY: 'There is no delivery on Sundays.',
  TOO_FAR: 'Only the next 3 days can be booked.',
  PAST_DATE: 'That day has already passed.',
  SLOT_PASSED: 'It is too late for that time today.',
  BAD_DATE: 'Please choose a valid date.',
  NOT_SIX_DIGITS: 'A pincode has 6 digits.',
  BAD_PINCODE: 'A pincode has 6 digits.',
  NOT_SERVICEABLE: 'We do not deliver to this pincode.',
};
export const errorText = (error: unknown) =>
  (error instanceof RequestError && MESSAGES[error.code]) || 'Something went wrong on our side. Please try again.';
