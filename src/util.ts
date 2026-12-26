export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, Math.max(0, ms)));

/** Exponential backoff with jitter, so many clients do not retry at the same moment. */
export function backoffMs(attempt: number, baseMs: number): number {
  const ceiling = Math.min(baseMs * 2 ** attempt, 8_000);
  return ceiling / 2 + Math.random() * (ceiling / 2);
}
