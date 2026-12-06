import { inflateRawSync } from 'node:zlib';
import { GoogleGenAI } from '@google/genai';
import { BlobNotFoundError, get } from '@vercel/blob';

const GEMINI_KEY_BLOB_PATH = 'timetrack/gemini-key-v1.json';

export interface ParsedWeekGoalItem {
  title: string;
  description?: string;
  criteria?: string;
}

export interface ParsedWeekGoalCategory {
  name: string;
  description?: string;
  items: ParsedWeekGoalItem[];
}

export interface ParsedWeekGoalsResult {
  title: string;
  categories: ParsedWeekGoalCategory[];
}

function buildCorsHeaders(request: Request): Record<string, string> {
  const origin = request.headers.get('origin') || '';
  const allowedOrigin =
    /^https:\/\/([a-z0-9-]+\.)?(airbnb710\.com|vercel\.app)$/i.test(origin) ||
    /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)
      ? origin
      : 'https://airbnb710.com';

  return {
    'Access-Control-Allow-Origin': allowedOrigin,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Cache-Control': 'no-store, no-cache, must-revalidate',
    Vary: 'Origin',
  };
}

async function readStoredApiKey(): Promise<string> {
  const envKey = (process.env.GEMINI_API_KEY || '').trim();
  if (envKey) return envKey;
  if (!process.env.BLOB_READ_WRITE_TOKEN) return '';
  try {
    const res = await get(GEMINI_KEY_BLOB_PATH, { access: 'private', useCache: false });
    if (!res || res.statusCode !== 200 || !res.stream) return '';
    const parsed = (await new Response(res.stream).json()) as { apiKey?: string };
    return typeof parsed?.apiKey === 'string' ? parsed.apiKey.trim() : '';
  } catch (err) {
    if (err instanceof BlobNotFoundError) return '';
    const msg = err instanceof Error ? err.message : String(err);
    if (/not\s*found|404|ENOENT/i.test(msg)) return '';
    throw err;
  }
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, h) => String.fromCharCode(parseInt(h, 16)));
}

/**
 * Extracts plain text from a `.docx` ZIP buffer (`word/document.xml`) with zero external dependencies.
 */
export function extractTextFromDocxBuffer(buf: Buffer): string {
  // Locate End of Central Directory (PK\x05\x06)
  let eocdOffset = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65558); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error('Uploaded file does not appear to be a valid .docx archive.');
  }

  const cdSize = buf.readUInt32LE(eocdOffset + 12);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);
  let pos = cdOffset;
  const cdEnd = cdOffset + cdSize;
  let xmlContent = '';

  while (pos + 46 <= cdEnd && pos + 46 <= buf.length) {
    if (buf.readUInt32LE(pos) !== 0x02014b50) break;
    const method = buf.readUInt16LE(pos + 10);
    const compSize = buf.readUInt32LE(pos + 20);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localHeaderOffset = buf.readUInt32LE(pos + 42);
    const fileName = buf.subarray(pos + 46, pos + 46 + nameLen).toString('utf8');

    if (fileName === 'word/document.xml') {
      const lhNameLen = buf.readUInt16LE(localHeaderOffset + 26);
      const lhExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
      const dataStart = localHeaderOffset + 30 + lhNameLen + lhExtraLen;
      const compressed = buf.subarray(dataStart, dataStart + compSize);
      const raw =
        method === 0 ? compressed : method === 8 ? inflateRawSync(compressed) : null;
      if (!raw) {
        throw new Error(`Unsupported .docx compression method (${method}).`);
      }
      xmlContent = raw.toString('utf8');
      break;
    }

    pos += 46 + nameLen + extraLen + commentLen;
  }

  if (!xmlContent) {
    throw new Error('Could not find word/document.xml inside the uploaded .docx file.');
  }

  const paragraphs: string[] = [];
  for (const pMatch of xmlContent.matchAll(/<w:p\b[^>]*>([\s\S]*?)<\/w:p>/g)) {
    const inner = pMatch[1];
    const parts: string[] = [];
    for (const tok of inner.matchAll(/<w:t\b[^>]*>([\s\S]*?)<\/w:t>|<w:tab\b[^>]*\/>|<w:br\b[^>]*\/>/g)) {
      if (tok[1] !== undefined) {
        parts.push(decodeXmlEntities(tok[1]));
      } else if (tok[0].startsWith('<w:tab')) {
        parts.push(' ');
      } else {
        parts.push('\n');
      }
    }
    const line = parts.join('').trim();
    if (line) paragraphs.push(line);
  }

  return paragraphs.join('\n\n');
}

function extractGoogleDocId(urlOrId: string): string | null {
  const m = urlOrId.match(/\/document\/d\/([a-zA-Z0-9_-]{15,})/);
  return m ? m[1] : null;
}

async function fetchGoogleDocPlainText(docUrl: string): Promise<string> {
  const docId = extractGoogleDocId(docUrl);
  if (!docId) {
    throw new Error('Could not find a Google Doc ID in that link.');
  }
  const exportUrl = `https://docs.google.com/document/d/${docId}/export?format=txt`;
  const resp = await fetch(exportUrl, { redirect: 'follow' });
  const contentType = resp.headers.get('content-type') || '';
  const body = await resp.text();
  if (!resp.ok || contentType.includes('text/html') || /<html[\s>]/i.test(body.slice(0, 300))) {
    throw new Error(
      'That Google Doc is private. Set sharing to "Anyone with the link can view", OR export it as .docx / .txt and upload it, OR paste the text below.'
    );
  }
  return body.replace(/^\uFEFF/, '').trim();
}

export function parseWeekGoalsOutput(rawText: string, fallbackTitle = 'Week Goals'): ParsedWeekGoalsResult {
  const cleaned = rawText
    .replace(/^```[a-z]*\s*/i, '')
    .replace(/\s*```$/, '')
    .trim();

  let title = fallbackTitle;
  const categories: ParsedWeekGoalCategory[] = [];
  let currentCat: ParsedWeekGoalCategory | null = null;
  let currentGoal: ParsedWeekGoalItem | null = null;
  let activeField: 'cat_desc' | 'desc' | 'criteria' | null = null;

  const ensureCategory = (name: string) => {
    const cat: ParsedWeekGoalCategory = { name: name.trim() || 'General', items: [] };
    categories.push(cat);
    currentCat = cat;
    currentGoal = null;
    activeField = null;
  };

  for (const rawLine of cleaned.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;

    if (/^TITLE:\s*/i.test(line)) {
      const t = line.replace(/^TITLE:\s*/i, '').trim();
      if (t) title = t;
      activeField = null;
      continue;
    }

    if (/^===CATEGORY:\s*/i.test(line)) {
      const catName = line.replace(/^===CATEGORY:\s*/i, '').replace(/^Category\s*\d+:\s*/i, '').trim();
      ensureCategory(catName || 'General');
      continue;
    }

    if (/^CAT_DESC:\s*/i.test(line)) {
      const desc = line.replace(/^CAT_DESC:\s*/i, '').trim();
      activeField = 'cat_desc';
      if (currentCat && desc && !/^none$/i.test(desc)) {
        currentCat.description = currentCat.description
          ? `${currentCat.description}\n\n${desc}`
          : desc;
      }
      continue;
    }

    if (/^---GOAL:\s*/i.test(line)) {
      const goalTitle = line.replace(/^---GOAL:\s*/i, '').trim();
      if (!goalTitle) continue;
      if (!currentCat) ensureCategory('General');
      currentGoal = { title: goalTitle };
      currentCat!.items.push(currentGoal);
      activeField = null;
      continue;
    }

    if (/^DESC:\s*/i.test(line)) {
      const desc = line.replace(/^DESC:\s*/i, '').trim();
      activeField = 'desc';
      if (currentGoal && desc && !/^none$/i.test(desc)) {
        currentGoal.description = currentGoal.description
          ? `${currentGoal.description}\n\n${desc}`
          : desc;
      }
      continue;
    }

    if (/^CRITERIA:\s*/i.test(line)) {
      const crit = line.replace(/^CRITERIA:\s*/i, '').trim();
      activeField = 'criteria';
      if (currentGoal && crit && !/^none$/i.test(crit)) {
        currentGoal.criteria = currentGoal.criteria
          ? `${currentGoal.criteria}\n\n${crit}`
          : crit;
      }
      continue;
    }

    // Preserve multi-line / multi-paragraph verbatim continuations
    if (activeField === 'cat_desc' && currentCat) {
      currentCat.description = currentCat.description
        ? `${currentCat.description}\n\n${line}`
        : line;
    } else if (activeField === 'desc' && currentGoal) {
      currentGoal.description = currentGoal.description
        ? `${currentGoal.description}\n\n${line}`
        : line;
    } else if (activeField === 'criteria' && currentGoal) {
      currentGoal.criteria = currentGoal.criteria
        ? `${currentGoal.criteria}\n\n${line}`
        : line;
    }
  }

  return {
    title,
    categories: categories.filter((c) => c.items.length > 0),
  };
}

export async function parseWeekGoalsWithGemini(
  sourceText: string,
  fallbackTitle: string
): Promise<ParsedWeekGoalPage> {
  const apiKey = await readStoredApiKey();
  if (!apiKey) {
    throw new Error('Gemini API key is not configured on the server.');
  }

  const prompt = [
    'You are ONLY splitting and placing a user\'s weekly goals document into structured fields. DO NOT rewrite, edit, summarize, shorten, fix grammar, or rephrase ANY of the user\'s text.',
    'Rules:',
    '- Copy the user\'s EXACT words verbatim into each field. Only remove decorative divider lines (like "____") and numbering labels (like "Category 1:", "Routine Goal 1:").',
    '- Week title line: TITLE: <exact title from the document>',
    '- Category header line: ===CATEGORY: <exact category name without "Category N:">',
    '- Category intro/description (if present): CAT_DESC: <exact verbatim paragraph(s) from the document — do NOT summarize>',
    '- For each non-empty goal in that category:',
    '  ---GOAL: <exact goal statement/headline from the document>',
    '  DESC: <exact verbatim description/reasoning paragraph(s) from the document — copy word-for-word, keeping every sentence, spelling, and punctuation as written; omit if there is no description>',
    '  CRITERIA: <exact verbatim achievement/pass sentence(s) from the document (e.g. sentences starting with "To achieve this...", "The bedtime to achieve this...", "You achieve this goal if..."); copy word-for-word without editing; omit if none is stated>',
    '- If a description or criteria has multiple paragraphs, prefix each paragraph with DESC: (or CRITERIA: / CAT_DESC:).',
    '- Skip empty/blank placeholder goals (for example "Introspection Goal 3" with no text after it).',
    '- Output ONLY lines using those exact prefixes (TITLE:, ===CATEGORY:, CAT_DESC:, ---GOAL:, DESC:, CRITERIA:). No markdown bolding, no code fences, no extra commentary.',
    '',
    'Document:',
    sourceText.slice(0, 24000),
  ].join('\n');

  const ai = new GoogleGenAI({ apiKey });
  const response = await ai.models.generateContent({
    model: 'gemini-2.5-flash',
    contents: prompt,
    config: { temperature: 0 },
  });

  return parseWeekGoalsOutput(response.text ?? '', fallbackTitle);
}

export async function OPTIONS(request: Request): Promise<Response> {
  return new Response(null, { status: 204, headers: buildCorsHeaders(request) });
}

export async function POST(request: Request): Promise<Response> {
  const headers = buildCorsHeaders(request);
  try {
    const body = (await request.json().catch(() => ({}))) as {
      rawText?: string;
      docUrl?: string;
      docxBase64?: string;
      fileName?: string;
    };

    let sourceText = '';
    if (typeof body.docxBase64 === 'string' && body.docxBase64.trim()) {
      const buf = Buffer.from(body.docxBase64.trim(), 'base64');
      sourceText = extractTextFromDocxBuffer(buf);
    } else if (typeof body.docUrl === 'string' && body.docUrl.trim()) {
      sourceText = await fetchGoogleDocPlainText(body.docUrl.trim());
    } else if (typeof body.rawText === 'string') {
      sourceText = body.rawText.trim();
    }

    if (!sourceText) {
      return Response.json(
        { ok: false, error: 'Upload a Google Doc (.docx / .txt), paste a Google Doc link, or paste your week goals text.' },
        { status: 400, headers }
      );
    }

    const fallbackTitle =
      typeof body.fileName === 'string' && body.fileName.trim()
        ? body.fileName.replace(/\.(docx|txt|md)$/i, '').trim()
        : 'Week Goals';

    const parsed = await parseWeekGoalsWithGemini(sourceText, fallbackTitle);
    if (parsed.categories.length === 0) {
      return Response.json(
        { ok: false, error: 'Could not extract any goals from that document.' },
        { status: 422, headers }
      );
    }

    return Response.json({ ok: true, page: parsed }, { status: 200, headers });
  } catch (err) {
    return Response.json(
      { ok: false, error: err instanceof Error ? err.message : 'Failed to import week goals.' },
      { status: 500, headers }
    );
  }
}
