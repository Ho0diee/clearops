export interface CategoryColorTheme {
  bg: string;
  border: string;
  accent: string;
  text: string;
  chipBg: string;
}

const PALETTE: CategoryColorTheme[] = [
  // 0: Emerald
  {
    bg: '#ecfdf5',
    border: '#a7f3d0',
    accent: '#059669',
    text: '#065f46',
    chipBg: '#d1fae5',
  },
  // 1: Cobalt
  {
    bg: '#eff6ff',
    border: '#bfdbfe',
    accent: '#2563eb',
    text: '#1e40af',
    chipBg: '#dbeafe',
  },
  // 2: Amber
  {
    bg: '#fffbeb',
    border: '#fde68a',
    accent: '#d97706',
    text: '#92400e',
    chipBg: '#fef3c7',
  },
  // 3: Rose
  {
    bg: '#fff1f2',
    border: '#fecdd3',
    accent: '#e11d48',
    text: '#9f1239',
    chipBg: '#ffe4e6',
  },
  // 4: Teal
  {
    bg: '#f0fdfa',
    border: '#99f6e4',
    accent: '#0d9488',
    text: '#115e59',
    chipBg: '#ccfbf1',
  },
  // 5: Violet
  {
    bg: '#f5f3ff',
    border: '#ddd6fe',
    accent: '#7c3aed',
    text: '#5b21b6',
    chipBg: '#ede9fe',
  },
  // 6: Orange
  {
    bg: '#fff7ed',
    border: '#fed7aa',
    accent: '#ea580c',
    text: '#9a3412',
    chipBg: '#ffedd5',
  },
  // 7: Sky
  {
    bg: '#f0f9ff',
    border: '#bae6fd',
    accent: '#0284c7',
    text: '#075985',
    chipBg: '#e0f2fe',
  },
  // 8: Lime
  {
    bg: '#f7fee7',
    border: '#d9f99d',
    accent: '#65a30d',
    text: '#3f6212',
    chipBg: '#ecfccb',
  },
  // 9: Fuchsia
  {
    bg: '#fdf4ff',
    border: '#f5d0fe',
    accent: '#c026d3',
    text: '#86198f',
    chipBg: '#fae8ff',
  },
];

const KNOWN_INDEX_BY_KEY: Record<string, number> = {
  'self inprovement': 0,
  'self improvement': 0,
  'audiobook app': 1,
  'community resources page': 2,
  'dads assistance': 3,
  'school': 4,
};

export function getCategoryPaletteIndex(category: string): number {
  const key = (category || '').trim().toLowerCase();
  if (key in KNOWN_INDEX_BY_KEY) {
    return KNOWN_INDEX_BY_KEY[key];
  }
  let hash = 0;
  for (let i = 0; i < key.length; i++) {
    hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
  }
  return hash % PALETTE.length;
}

export function getCategoryColor(category: string): CategoryColorTheme {
  return PALETTE[getCategoryPaletteIndex(category)];
}

export function getSubcategoryColor(
  parentCategory: string,
  subcategoryName: string,
): CategoryColorTheme {
  const parentIdx = getCategoryPaletteIndex(parentCategory);
  const subKey = (subcategoryName || '').trim().toLowerCase();
  let hash = 2166136261;
  for (let i = 0; i < subKey.length; i++) {
    hash ^= subKey.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  const offset = 1 + (hash % (PALETTE.length - 1));
  return PALETTE[(parentIdx + offset) % PALETTE.length];
}
