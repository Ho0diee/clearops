export interface CategoryColorTheme {
  id: string;
  label: string;
  bg: string;
  border: string;
  accent: string;
  text: string;
  chipBg: string;
}

function darkTheme(
  id: string,
  label: string,
  rgb: string,
  accent: string,
  text: string,
): CategoryColorTheme {
  return {
    id,
    label,
    bg: `rgba(${rgb}, 0.07)`,
    border: `rgba(${rgb}, 0.2)`,
    accent,
    text,
    chipBg: `rgba(${rgb}, 0.14)`,
  };
}

// Dark-theme palette: muted 400 accents with soft tinted surfaces.
// Order is preserved so every category keeps the same hue it always had.
export const CATEGORY_COLOR_PALETTE: CategoryColorTheme[] = [
  darkTheme('emerald', 'Green', '52, 211, 153', '#34d399', '#a7f3d0'), // 0: Emerald
  darkTheme('blue', 'Blue', '96, 165, 250', '#60a5fa', '#bfdbfe'), // 1: Blue
  darkTheme('amber', 'Amber', '251, 191, 36', '#fbbf24', '#fde68a'), // 2: Amber
  darkTheme('rose', 'Pink', '251, 113, 133', '#fb7185', '#fecdd3'), // 3: Rose
  darkTheme('teal', 'Teal', '45, 212, 191', '#2dd4bf', '#99f6e4'), // 4: Teal
  darkTheme('violet', 'Purple', '167, 139, 250', '#a78bfa', '#ddd6fe'), // 5: Violet
  darkTheme('orange', 'Orange', '251, 146, 60', '#fb923c', '#fed7aa'), // 6: Orange
  darkTheme('sky', 'Sky', '56, 189, 248', '#38bdf8', '#bae6fd'), // 7: Sky
  darkTheme('lime', 'Lime', '163, 230, 53', '#a3e635', '#d9f99d'), // 8: Lime
  darkTheme('fuchsia', 'Fuchsia', '232, 121, 249', '#e879f9', '#f5d0fe'), // 9: Fuchsia
];

const KNOWN_INDEX_BY_KEY: Record<string, number> = {
  'self inprovement': 0,
  'self improvement': 0,
  'audiobook app': 1,
  'community resources page': 2,
  'dads assistance': 3,
  'school': 4,
};

export function getCategoryPaletteIndex(
  category: string,
  customColors?: Record<string, string>,
): number {
  const key = (category || '').trim().toLowerCase();
  const customId = customColors?.[key];
  if (customId) {
    const customIdx = CATEGORY_COLOR_PALETTE.findIndex((c) => c.id === customId);
    if (customIdx !== -1) return customIdx;
  }
  if (key in KNOWN_INDEX_BY_KEY) {
    return KNOWN_INDEX_BY_KEY[key];
  }
  let hash = 0;
  for (let i = 0; i < key.length; i++) {
    hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
  }
  return hash % CATEGORY_COLOR_PALETTE.length;
}

export function getCategoryColor(
  category: string,
  customColors?: Record<string, string>,
): CategoryColorTheme {
  return CATEGORY_COLOR_PALETTE[getCategoryPaletteIndex(category, customColors)];
}

export function getSubcategoryColor(
  parentCategory: string,
  subcategoryName: string,
  customColors?: Record<string, string>,
): CategoryColorTheme {
  const parentIdx = getCategoryPaletteIndex(parentCategory, customColors);
  const subKey = (subcategoryName || '').trim().toLowerCase();
  let hash = 2166136261;
  for (let i = 0; i < subKey.length; i++) {
    hash ^= subKey.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  const offset = 1 + (hash % (CATEGORY_COLOR_PALETTE.length - 1));
  return CATEGORY_COLOR_PALETTE[(parentIdx + offset) % CATEGORY_COLOR_PALETTE.length];
}
