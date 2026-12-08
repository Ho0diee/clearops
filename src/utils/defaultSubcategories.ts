import type { TimeEntry } from '../types/tracker';

/**
 * Clean best-guess per-category subcategory lists derived from the user's recent
 * tracked history (cross-category slip-ups filtered out). These only populate the
 * selectable box picker — existing historical entries are never modified.
 */
export const DEFAULT_CATEGORY_SUBCATEGORIES: Record<string, string[]> = {
  introspection: [
    'Weekly goal setting',
    'Refining & Reviewing calendar',
    'Gemini Reflection',
    'Journaling',
    'Preparing for tomorrow',
    'Thinking',
    'Reflection',
    'Long term planning',
    'ADCG goals & timeline',
    'Organizing',
  ],
  'baseline needs': [
    "I'm only sleeping",
    'Bathroom',
    'Laundry',
    'Heading home',
    'Eating',
    'Getting Water and coffee',
    'Shower',
    'Brushing teeth',
    'Cleaning Room',
    'Relaxing',
    'Dinner at moms',
    'Dinner at dads',
    'Papas',
    'Lunch',
  ],
  school: [
    'School',
    'AP EVO HW',
    'Math HW',
    'Marketing class',
    'Driving to school',
    'Driving from school',
  ],
  routine: [
    'Morning routine',
    'Getting ready for bed',
    'Nightly Routine',
    'Clean and audiobook',
    'Preparing for tomorrow',
    'Journaling',
  ],
  'audiobook app': [
    'Beta app launch work',
    'Fixing bugs',
    'UI edits',
    'Big update',
    'Post launch work',
    'Users',
  ],
  'intuition app': [
    'Intuition issues',
    'Fixing bugs',
    'Testing layout',
  ],
  shenanigans: [
    'Gaming',
    'Stalling',
    'Watching YT',
    'Brother',
  ],
  'dads assistance': [
    'Outside work',
    'Fixing house',
    'Talking to dad',
  ],
  'community resources page': [
    'Meeting with rocky',
    'Valdes',
  ],
  'media work': [
    'OBS',
  ],
  'alan day': [
    'Meeting',
    'Meeting prep',
    'Work shift',
  ],
  adcg: [
    'Work shift',
    'Meeting',
    'Meeting prep',
  ],
  planning: [
    'Refining & Reviewing calendar',
    'Weekly goal setting',
    'Preparing for tomorrow',
  ],
};

function normalizeApostrophes(s: string): string {
  return s.replace(/[\u2018\u2019]/g, "'").trim().toLowerCase();
}

/**
 * Returns the locked list of selectable subcategories for a single category:
 * 1. Custom subcategories explicitly added to this category (persisted in state).
 * 2. Clean best-guess defaults for this category (if defined).
 * 3. For any brand-new / unmapped category without defaults, falls back to unique
 *    tasks previously logged under that exact category.
 */
export function getSubcategoriesForCategory(
  category: string,
  customMap: Record<string, string[]> | undefined,
  entries: TimeEntry[]
): string[] {
  const catKey = category.trim().toLowerCase();
  if (!catKey) return [];

  const result: string[] = [];
  const seen = new Set<string>();
  const push = (raw: string) => {
    const clean = raw.trim();
    const k = normalizeApostrophes(clean);
    if (clean && !seen.has(k)) {
      seen.add(k);
      result.push(clean);
    }
  };

  // 1. User-added subcategories for this category come first
  const custom = customMap?.[catKey];
  if (Array.isArray(custom)) {
    for (const item of custom) push(item);
  }

  // 2. Curated defaults for this category
  const defaults = DEFAULT_CATEGORY_SUBCATEGORIES[catKey];
  if (Array.isArray(defaults)) {
    for (const item of defaults) push(item);
  } else {
    // 3. Unmapped / custom category: derive from tasks logged under that exact category
    const counts = new Map<string, { label: string; count: number; lastMs: number }>();
    for (const e of entries) {
      if (e.category.trim().toLowerCase() !== catKey) continue;
      const t = e.task.trim();
      if (!t) continue;
      const k = normalizeApostrophes(t);
      const prev = counts.get(k);
      if (prev) {
        prev.count += 1;
        if (e.endMs > prev.lastMs) {
          prev.lastMs = e.endMs;
          prev.label = t;
        }
      } else {
        counts.set(k, { label: t, count: 1, lastMs: e.endMs });
      }
    }
    const sorted = Array.from(counts.values()).sort(
      (a, b) => b.count - a.count || b.lastMs - a.lastMs
    );
    for (const s of sorted) push(s.label);
  }

  return result;
}
