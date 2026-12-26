/** Every message the agent can send. Texts use {placeholders}; docs/messages.md lists them all. */
export const TEMPLATE_KEYS = [
  'opening_unreachable', 'opening_address', 'opening_future', 'opening_refused', 'opening_cash', 'opening_unknown', 'local_line', 'reminder',
  'ask_day_slot', 'ask_day', 'ask_slot', 'offer_slot', 'confirm_slot',
  'problem_sunday', 'problem_too_far', 'problem_past', 'problem_slot_passed', 'no_slots',
  'ask_line1', 'ask_landmark', 'ask_pincode', 'pincode_not_six', 'pincode_not_serviceable', 'confirm_address', 'confirm_address_no_landmark', 'ask_address_fix',
  'confirm_prepaid', 'confirm_rto',
  'done_reattempt', 'done_address', 'done_prepaid', 'done_rto', 'done_opt_out', 'saved', 'rejected',
  'no_discount', 'offer_choices', 'redirect', 'clarify', 'info', 'welcome', 'abuse_close', 'wrong_person', 'handover', 'not_allowed', 'already_received',
  'note_saved', 'note_sent', 'note_late',
] as const;
export type TemplateKey = (typeof TEMPLATE_KEYS)[number];
export interface LanguagePack {
  greeting: { friendly: string; formal: string }; // starts every opening
  templates: Record<TemplateKey, string>;
  formal: Partial<Record<TemplateKey, string>>; // replaces the normal text for brands with a formal tone
  slots: { morning: string; afternoon: string; evening: string };
  days: string[]; // Sunday first
  months: string[]; // January first
  relative: [string, string, string]; // today, tomorrow, day after tomorrow
}
