/** All times are shown in Indian time, wherever the reader is. */
const zone = 'Asia/Kolkata';
export const clock = (iso: string) => new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: zone });
export const dayName = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: zone });

export function duration(seconds: number): string {
  if (seconds < 1) return '< 1 s';
  if (seconds < 60) return `${Math.round(seconds)} s`;
  if (seconds < 3600) return `${Math.round(seconds / 60)} min`;
  if (seconds < 86_400) return `${(seconds / 3600).toFixed(1).replace('.0', '')} h`;
  return `${(seconds / 86_400).toFixed(1).replace('.0', '')} days`;
}
export const since = (iso: string) => duration((Date.now() - Date.parse(iso)) / 1000);

/** Short enough for a list: the time today, otherwise the day. */
export const ago = (iso: string) => (dayName(iso) === dayName(new Date().toISOString()) ? clock(iso) : dayName(iso));
