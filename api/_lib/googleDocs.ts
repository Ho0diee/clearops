import { createHash } from 'node:crypto';

export const DEFAULT_WEEK_GOALS_DOC_ID = '1e-FdRNaRgPcefVDDQOWsVRXhc_L1r6B63aI44TlCb7g';
export const DEFAULT_WEEK_GOALS_DOC_URL = `https://docs.google.com/document/d/${DEFAULT_WEEK_GOALS_DOC_ID}/edit`;

export interface GoogleDocTabContent {
  tabId: string;
  title: string;
  text: string;
  textHash: string;
  endIndex: number;
}

interface DocsParagraphElement {
  textRun?: { content?: string };
}

interface DocsStructuralElement {
  endIndex?: number;
  paragraph?: {
    elements?: DocsParagraphElement[];
  };
  table?: {
    tableRows?: Array<{
      tableCells?: Array<{
        content?: DocsStructuralElement[];
      }>;
    }>;
  };
}

interface DocsTab {
  tabProperties?: {
    tabId?: string;
    title?: string;
  };
  documentTab?: {
    body?: {
      content?: DocsStructuralElement[];
    };
  };
  childTabs?: DocsTab[];
}

interface DocsDocumentResponse {
  title?: string;
  tabs?: DocsTab[];
  body?: {
    content?: DocsStructuralElement[];
  };
  error?: {
    code?: number;
    message?: string;
    status?: string;
  };
}

export function extractGoogleDocId(rawInput?: string): string | null {
  const trimmed = (rawInput || '').trim();
  if (!trimmed) return null;
  if (/^[a-zA-Z0-9_-]{20,}$/.test(trimmed)) return trimmed;
  const match = trimmed.match(/\/document\/d\/([a-zA-Z0-9_-]+)/);
  return match ? match[1] : null;
}

export function hashDocText(text: string): string {
  const normalized = text.replace(/\r\n/g, '\n').trim();
  return createHash('sha256').update(normalized, 'utf8').digest('hex').slice(0, 16);
}

function extractElementsText(elements: DocsStructuralElement[] | undefined): string {
  if (!Array.isArray(elements)) return '';
  const chunks: string[] = [];
  for (const el of elements) {
    if (el.paragraph?.elements) {
      let line = '';
      for (const pe of el.paragraph.elements) {
        if (typeof pe.textRun?.content === 'string') {
          line += pe.textRun.content;
        }
      }
      chunks.push(line);
    } else if (el.table?.tableRows) {
      for (const row of el.table.tableRows) {
        const cellTexts: string[] = [];
        for (const cell of row.tableCells || []) {
          const t = extractElementsText(cell.content).trim();
          if (t) cellTexts.push(t);
        }
        if (cellTexts.length > 0) {
          chunks.push(`${cellTexts.join(' | ')}\n`);
        }
      }
    }
  }
  return chunks.join('').replace(/\r\n/g, '\n').trim();
}

function getBodyEndIndex(elements: DocsStructuralElement[] | undefined): number {
  if (!Array.isArray(elements) || elements.length === 0) return 1;
  let maxEnd = 1;
  for (const el of elements) {
    if (typeof el.endIndex === 'number' && el.endIndex > maxEnd) {
      maxEnd = el.endIndex;
    }
  }
  return maxEnd;
}

function flattenTabs(tabs: DocsTab[] | undefined, out: GoogleDocTabContent[]): void {
  if (!Array.isArray(tabs)) return;
  for (const tab of tabs) {
    const tabId = tab.tabProperties?.tabId?.trim();
    const title = tab.tabProperties?.title?.trim() || 'Untitled Tab';
    const content = tab.documentTab?.body?.content;
    if (tabId) {
      const text = extractElementsText(content);
      out.push({
        tabId,
        title,
        text,
        textHash: hashDocText(text),
        endIndex: getBodyEndIndex(content),
      });
    }
    if (Array.isArray(tab.childTabs) && tab.childTabs.length > 0) {
      flattenTabs(tab.childTabs, out);
    }
  }
}

export class GoogleDocsAuthError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'GoogleDocsAuthError';
    this.status = status;
  }
}

export async function fetchGoogleDocTabs(
  docId: string,
  accessToken: string
): Promise<{ documentTitle: string; tabs: GoogleDocTabContent[] }> {
  const url = `https://docs.googleapis.com/v1/documents/${encodeURIComponent(docId)}?includeTabsContent=true`;
  const resp = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  const data = (await resp.json().catch(() => ({}))) as DocsDocumentResponse;
  if (!resp.ok) {
    const msg = data.error?.message || `Google Docs API failed (HTTP ${resp.status})`;
    if (resp.status === 401 || resp.status === 403) {
      throw new GoogleDocsAuthError(msg, resp.status);
    }
    throw new Error(msg);
  }

  const tabs: GoogleDocTabContent[] = [];
  if (Array.isArray(data.tabs) && data.tabs.length > 0) {
    flattenTabs(data.tabs, tabs);
  } else if (data.body?.content) {
    const text = extractElementsText(data.body.content);
    tabs.push({
      tabId: 't.0',
      title: data.title?.trim() || 'Week Goals',
      text,
      textHash: hashDocText(text),
      endIndex: getBodyEndIndex(data.body.content),
    });
  }

  return {
    documentTitle: data.title?.trim() || 'Week Goals',
    tabs,
  };
}

export interface FormattableWeekGoalPage {
  title: string;
  categories: Array<{
    name: string;
    description?: string;
    items: Array<{
      title: string;
      description?: string;
      criteria?: string;
    }>;
  }>;
}

const LONG_LINE = '_____________________________________________________________________';

export function formatWeekGoalPageForDoc(page: FormattableWeekGoalPage): string {
  const lines: string[] = [];
  lines.push(page.title.trim() || 'Week Goals');
  lines.push(LONG_LINE);

  page.categories.forEach((cat, catIdx) => {
    lines.push(LONG_LINE);
    lines.push(`Category ${catIdx + 1}: ${cat.name.trim() || 'General'}`);
    if (cat.description?.trim()) {
      lines.push('');
      lines.push(cat.description.trim());
    }
    lines.push(LONG_LINE);

    cat.items.forEach((item, itemIdx) => {
      lines.push('');
      lines.push(`${cat.name.trim() || 'General'} Goal ${itemIdx + 1}:`);
      lines.push(item.title.trim());
      if (item.description?.trim()) {
        lines.push('');
        lines.push(item.description.trim());
      }
      if (item.criteria?.trim()) {
        lines.push('');
        lines.push(item.criteria.trim());
      }
      lines.push(LONG_LINE);
    });
  });

  return `${lines.join('\n').trim()}\n`;
}

export async function writeWeekGoalPageToDocTab(opts: {
  docId: string;
  tabId?: string;
  tabTitle: string;
  formattedText: string;
  accessToken: string;
}): Promise<{ tabId: string; textHash: string }> {
  const { docId, tabTitle, formattedText, accessToken } = opts;
  let targetTabId = opts.tabId?.trim() || '';

  // 1. Fetch current tabs so we know whether targetTabId exists and its endIndex
  const doc = await fetchGoogleDocTabs(docId, accessToken);
  let existingTab = targetTabId
    ? doc.tabs.find((t) => t.tabId === targetTabId)
    : undefined;

  // 2. If no tab exists yet, create a new tab in the Google Doc
  if (!existingTab) {
    const createResp = await fetch(
      `https://docs.googleapis.com/v1/documents/${encodeURIComponent(docId)}:batchUpdate`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          requests: [
            {
              addDocumentTab: {
                tabProperties: {
                  title: tabTitle.trim().slice(0, 80) || 'Week Goals',
                },
              },
            },
          ],
        }),
      }
    );
    const createData = (await createResp.json().catch(() => ({}))) as {
      replies?: Array<{
        addDocumentTab?: { tabProperties?: { tabId?: string } };
      }>;
      error?: { message?: string };
    };
    if (!createResp.ok) {
      const msg =
        createData.error?.message ||
        `Could not create Google Doc tab (HTTP ${createResp.status})`;
      if (createResp.status === 401 || createResp.status === 403) {
        throw new GoogleDocsAuthError(msg, createResp.status);
      }
      throw new Error(msg);
    }
    const createdId =
      createData.replies?.[0]?.addDocumentTab?.tabProperties?.tabId?.trim();
    if (!createdId) {
      throw new Error('Google Docs did not return a tabId for the new tab.');
    }
    targetTabId = createdId;
    existingTab = {
      tabId: createdId,
      title: tabTitle,
      text: '',
      textHash: hashDocText(''),
      endIndex: 2,
    };
  }

  // 3. Replace the tab's body text cleanly
  const requests: Array<Record<string, unknown>> = [];
  if (existingTab.endIndex > 2) {
    requests.push({
      deleteContentRange: {
        range: {
          startIndex: 1,
          endIndex: existingTab.endIndex - 1,
          tabId: targetTabId,
        },
      },
    });
  }
  requests.push({
    insertText: {
      location: {
        index: 1,
        tabId: targetTabId,
      },
      text: formattedText,
    },
  });

  const updateResp = await fetch(
    `https://docs.googleapis.com/v1/documents/${encodeURIComponent(docId)}:batchUpdate`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ requests }),
    }
  );

  if (!updateResp.ok) {
    const errJson = (await updateResp.json().catch(() => ({}))) as {
      error?: { message?: string };
    };
    const msg =
      errJson.error?.message ||
      `Google Docs update failed (HTTP ${updateResp.status})`;
    if (updateResp.status === 401 || updateResp.status === 403) {
      throw new GoogleDocsAuthError(msg, updateResp.status);
    }
    throw new Error(msg);
  }

  return {
    tabId: targetTabId,
    textHash: hashDocText(formattedText),
  };
}
