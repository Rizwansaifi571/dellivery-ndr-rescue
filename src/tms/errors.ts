/** Every error code we have seen from the TMS. See docs/tms-findings.md. */
export type TmsErrorCode =
  | 'BAD_JSON' | 'UNAUTHORIZED' | 'NOT_FOUND' | 'OPTED_OUT' | 'BAD_DATE' | 'SUNDAY' | 'BAD_SLOT'
  | 'BAD_PINCODE' | 'NOT_SERVICEABLE' | 'BAD_ADDRESS' | 'BAD_MODE' | 'INTERNAL' | (string & {});

/** The TMS answered with an error. */
export class TmsApiError extends Error {
  override name = 'TmsApiError';
  constructor(readonly status: number, readonly code: TmsErrorCode, message: string) {
    super(message);
  }
}

/** No usable answer: timeout, dropped connection or unreadable body. A write may or may not have landed. */
export class TmsNoAnswerError extends Error {
  override name = 'TmsNoAnswerError';
}

/** The TMS answered 200 with something we cannot read. For a write that proves nothing, so it counts as "no answer". */
export class TmsUnreadableError extends TmsNoAnswerError {
  override name = 'TmsUnreadableError';
}

/** We ran out of time before sending the request. */
export class TmsDeadlineError extends Error {
  override name = 'TmsDeadlineError';
}

/** A clear "no" from the TMS. Repeating the same request cannot help. */
export function isRejection(error: unknown): error is TmsApiError {
  return error instanceof TmsApiError && error.status >= 400 && error.status < 500 && ![408, 425, 429].includes(error.status);
}
