import type { TimeEntry } from '../types/tracker.js';

export interface TaskSuggestion {
  task: string;
  count: number;
  category: string;
}

const STOP_WORDS = new Set(['a', 'an', 'the', 'to', 'for', 'of', 'in', 'on', 'and', 'with']);

export function stemWord(raw: string): string {
  let w = raw.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (w.length <= 2) return w;

  if (w.endsWith('ying') && w.length > 5) {
    return `${w.slice(0, -4)}y`;
  }
  if (w.endsWith('ies') && w.length > 4) {
    return `${w.slice(0, -3)}y`;
  }
  if (w.endsWith('ing') && w.length > 5) {
    let base = w.slice(0, -3);
    // Collapse doubled consonant from -ing (e.g. running -> run, planning -> plan)
    if (
      base.length >= 3 &&
      base[base.length - 1] === base[base.length - 2] &&
      !'lsz'.includes(base[base.length - 1])
    ) {
      base = base.slice(0, -1);
    }
    return base;
  }
  if (w.endsWith('ed') && w.length > 4) {
    let base = w.slice(0, -2);
    if (base.length >= 3 && base[base.length - 1] === base[base.length - 2]) {
      base = base.slice(0, -1);
    }
    return base;
  }
  if (w.endsWith('es') && w.length > 4) {
    return w.slice(0, -2);
  }
  if (w.endsWith('s') && !w.endsWith('ss') && w.length > 3) {
    return w.slice(0, -1);
  }
  return w;
}

function tokenizeWords(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 0 && !STOP_WORDS.has(w));
}

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (Math.abs(m - n) > 3) return Math.abs(m - n);

  const dp: number[] = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const temp = dp[j];
      if (a[i - 1] === b[j - 1]) {
        dp[j] = prev;
      } else {
        dp[j] = 1 + Math.min(prev, dp[j], dp[j - 1]);
      }
      prev = temp;
    }
  }
  return dp[n];
}

export function findTaskUmbrellaSuggestions(
  query: string,
  entries: TimeEntry[],
  limit = 3,
  options?: { maxAgeDays?: number; nowMs?: number }
): TaskSuggestion[] {
  const trimmed = query.trim();
  if (trimmed.length < 2) return [];

  const maxAgeDays = options?.maxAgeDays ?? 30;
  const nowMs = options?.nowMs ?? Date.now();
  const cutoffMs = maxAgeDays > 0 ? nowMs - maxAgeDays * 86_400_000 : 0;

  const queryLower = trimmed.toLowerCase();
  const queryWords = tokenizeWords(trimmed);
  const queryStems = queryWords.map(stemWord).filter(Boolean);
  const queryStemJoined = queryStems.join(' ');
  const queryCompact = queryLower.replace(/[^a-z0-9]/g, '');

  // Aggregate unique tasks case-insensitively, keeping most recent canonical casing & category
  const aggregated = new Map<
    string,
    { task: string; count: number; lastUsedMs: number; category: string }
  >();

  for (const entry of entries) {
    const t = (entry.task || '').trim();
    if (!t) continue;
    const key = t.toLowerCase();
    const prev = aggregated.get(key);
    const ts = Math.max(entry.endMs || 0, entry.updatedAtMs || 0);
    if (!prev) {
      aggregated.set(key, {
        task: t,
        count: 1,
        lastUsedMs: ts,
        category: entry.category,
      });
    } else {
      prev.count += 1;
      if (ts >= prev.lastUsedMs) {
        prev.lastUsedMs = ts;
        prev.task = t;
        prev.category = entry.category;
      }
    }
  }

  const scored: Array<{
    task: string;
    count: number;
    category: string;
    score: number;
    lastUsedMs: number;
  }> = [];

  for (const [candLower, info] of aggregated.entries()) {
    // Skip if already exact match (case-insensitive)
    if (candLower === queryLower) continue;
    // Expire suggestions unused for more than maxAgeDays
    if (cutoffMs > 0 && info.lastUsedMs > 0 && info.lastUsedMs < cutoffMs) continue;

    const candWords = tokenizeWords(info.task);
    const candStems = candWords.map(stemWord).filter(Boolean);
    const candStemJoined = candStems.join(' ');
    const candCompact = candLower.replace(/[^a-z0-9]/g, '');

    let score = 0;

    // 1. Exact stem match (e.g. "journal" <-> "Journaling", "read" <-> "Reading", "workout" <-> "Workouts")
    if (queryStemJoined && candStemJoined && queryStemJoined === candStemJoined) {
      score = 100;
    }
    // 2. Prefix match (e.g. "jour" -> "Journaling")
    else if (candLower.startsWith(queryLower) || candCompact.startsWith(queryCompact)) {
      score = 80;
    } else if (queryLower.startsWith(candLower) || queryCompact.startsWith(candCompact)) {
      score = 75;
    }
    // 3. Stem/word overlap across multi-word tasks
    else if (queryStems.length > 0 && candStems.length > 0) {
      let overlap = 0;
      for (const qs of queryStems) {
        if (candStems.some((cs) => cs === qs || (qs.length >= 4 && cs.startsWith(qs)))) {
          overlap += 1;
        }
      }
      if (overlap > 0) {
        score = Math.round(50 + (overlap / Math.max(queryStems.length, candStems.length)) * 30);
      }
    }

    // 4. Typo tolerance (Levenshtein <= 2 for >= 5-char compact query, e.g. "journling" -> "Journaling")
    if (score === 0 && queryCompact.length >= 5 && candCompact.length >= 5) {
      const dist = levenshtein(queryCompact, candCompact);
      if (dist <= 2) {
        score = 65 - dist * 10;
      } else if (queryWords.length === 1 && candWords.length === 1) {
        const stemDist = levenshtein(queryStems[0] || queryCompact, candStems[0] || candCompact);
        if (stemDist <= 2) {
          score = 60 - stemDist * 10;
        }
      }
    }

    if (score > 0) {
      scored.push({
        task: info.task,
        count: info.count,
        category: info.category,
        score,
        lastUsedMs: info.lastUsedMs,
      });
    }
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (b.count !== a.count) return b.count - a.count;
    return b.lastUsedMs - a.lastUsedMs;
  });

  return scored.slice(0, limit).map(({ task, count, category }) => ({
    task,
    count,
    category,
  }));
}
