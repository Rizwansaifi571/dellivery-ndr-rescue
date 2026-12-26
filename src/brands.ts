import { z } from 'zod';
import { LANGUAGES, type Language } from './agent/language';
import type { Source } from './agent/service';
import type { Session } from './console/session';
import type { Context } from './context';
import type { Queryable } from './db/db';

/**
 * What each brand allows the agent to do. STOP is not in the list on purpose: it always works and cannot be switched off.
 * A person at the desk may still do everything.
 */
export const BRAND_ACTIONS = ['reattempt', 'address', 'prepaid', 'rto'] as const;
export const TONES = ['friendly', 'formal'] as const;
export const settingsSchema = z.object({
  tone: z.enum(TONES),
  actions: z.array(z.enum(BRAND_ACTIONS)),
  languages: z.array(z.enum(LANGUAGES)).min(1),
});
export type BrandSettings = z.infer<typeof settingsSchema>;

export const DEFAULT_SETTINGS: BrandSettings = { tone: 'friendly', actions: [...BRAND_ACTIONS], languages: [...LANGUAGES] };

/** Chats of the eval hooks always use the default, so a brand setting can never break a hidden test. */
export async function settingsFor(db: Queryable, brand: string, source: Source): Promise<BrandSettings> {
  if (source === 'test_hook') return DEFAULT_SETTINGS;
  const [row] = await db.query<BrandSettings>('select tone, actions, languages from brand_settings where brand = $1', [brand]);
  return row ?? DEFAULT_SETTINGS;
}

/** The customer's language if the brand allows it, otherwise English or the first allowed one. We still understand all of them. */
export function replyLanguage({ languages }: BrandSettings, wanted: Language | null): Language {
  if (wanted && languages.includes(wanted)) return wanted;
  return languages.includes('en') ? 'en' : languages[0]!;
}

export interface BrandView extends BrandSettings {
  brand: string;
  isDefault: boolean;
  changes: { id: number; by: string; at: string; before: BrandSettings; after: BrandSettings }[];
}

export async function listBrands(db: Queryable): Promise<BrandView[]> {
  const [brands, changes] = await Promise.all([
    db.query(`select n.brand, s.tone, s.actions, s.languages from (select distinct brand from ndrs) n left join brand_settings s using (brand) order by brand`),
    db.query('select id::int as id, brand, changed_by, changed_at, before, after from brand_changes order by id desc limit 200'),
  ]);
  return brands.map((b) => ({
    brand: b.brand, isDefault: !b.tone, ...(b.tone ? { tone: b.tone, actions: b.actions, languages: b.languages } : DEFAULT_SETTINGS),
    changes: changes.filter((c) => c.brand === b.brand).slice(0, 10).map((c) => ({ id: c.id, by: c.changed_by, at: c.changed_at.toISOString(), before: c.before, after: c.after })),
  }));
}

/** Saves the settings and records who changed what, in one transaction. Returns false for an unknown brand. */
export async function saveBrand(ctx: Context, session: Session, brand: string, wish: BrandSettings): Promise<boolean> {
  // A fixed order without doubles, so that "nothing changed" is easy to see.
  const after: BrandSettings = {
    tone: wish.tone, actions: BRAND_ACTIONS.filter((a) => wish.actions.includes(a)), languages: LANGUAGES.filter((l) => wish.languages.includes(l)),
  };
  if (!(await ctx.db.query('select 1 from ndrs where brand = $1 limit 1', [brand])).length) return false;
  await ctx.db.tx(async (q) => {
    // The insert makes sure there is a row to lock, so two people saving at once are recorded one after the other.
    await q.query('insert into brand_settings (brand, tone, actions, languages) values ($1, $2, $3, $4) on conflict do nothing',
      [brand, DEFAULT_SETTINGS.tone, DEFAULT_SETTINGS.actions, DEFAULT_SETTINGS.languages]);
    const [before] = await q.query('select tone, actions, languages from brand_settings where brand = $1 for update', [brand]);
    if (JSON.stringify(before) === JSON.stringify(after)) return;
    await q.query('update brand_settings set tone = $2, actions = $3, languages = $4 where brand = $1', [brand, after.tone, after.actions, after.languages]);
    await q.query('insert into brand_changes (brand, changed_by, before, after) values ($1, $2, $3::jsonb, $4::jsonb)', [brand, session.name, JSON.stringify(before), JSON.stringify(after)]);
  });
  return true;
}
