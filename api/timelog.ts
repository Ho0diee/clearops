import { requireOwner } from './_lib/intuitionOwnerSession.js';
import { BlobNotFoundError, get, put } from '@vercel/blob';
import type { TimeEntry, TrackerState } from '../src/types/tracker.js';
import { backfillMissingSeriesGroups } from '../src/utils/goalRecurrence.js';

const BLOB_PATH = 'timetrack/state-v1.json';

function corsHeaders(request: Request): Record<string, string> {
  const origin = request.headers.get('origin') || '*';
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Cache-Control': 'no-store',
  };
}

async function readRemoteState(): Promise<TrackerState | null> {
  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    return null;
  }

  try {
    const res = await get(BLOB_PATH, {
      access: 'private',
      useCache: false,
    });
    if (!res || res.statusCode !== 200 || !res.stream) {
      return null;
    }
    const data = (await new Response(res.stream).json()) as TrackerState;
    return data && typeof data === 'object' ? data : null;
  } catch (err) {
    if (err instanceof BlobNotFoundError) {
      return null;
    }
    const msg = err instanceof Error ? err.message : String(err);
    if (/not\s*found|404|ENOENT/i.test(msg)) {
      return null;
    }
    throw err;
  }
}

async function writeRemoteState(state: TrackerState): Promise<void> {
  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    return;
  }
  await put(BLOB_PATH, JSON.stringify(state), {
    access: 'private',
    contentType: 'application/json',
    allowOverwrite: true,
    addRandomSuffix: false,
  });
}

export async function OPTIONS(request: Request): Promise<Response> {
  return new Response(null, { status: 204, headers: corsHeaders(request) });
}

export async function GET(request: Request): Promise<Response> {
  const accessError = requireOwner(request);
  if (accessError) return accessError;
  const headers = corsHeaders(request);
  try {
    const state = await readRemoteState();
    return Response.json({ ok: true, state }, { status: 200, headers });
  } catch (err) {
    return Response.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to load time tracker state',
      },
      { status: 500, headers }
    );
  }
}

export async function POST(request: Request): Promise<Response> {
  const accessError = requireOwner(request);
  if (accessError) return accessError;
  const headers = corsHeaders(request);
  try {
    const body = (await request.json()) as { state?: TrackerState };
    const incoming = body?.state;
    if (!incoming || typeof incoming !== 'object' || !Array.isArray(incoming.entries)) {
      return Response.json(
        { ok: false, error: 'Missing valid state payload' },
        { status: 400, headers }
      );
    }

    if (incoming.dayGoals && typeof incoming.dayGoals === 'object') {
      incoming.dayGoals = backfillMissingSeriesGroups(incoming.dayGoals);
    }

    const existing = await readRemoteState();
    let winning: TrackerState;
    if (existing && (existing.updatedAtMs ?? 0) > (incoming.updatedAtMs ?? 0)) {
      winning = existing;
    } else if (
      existing &&
      (existing.entries?.length ?? 0) - (incoming.entries?.length ?? 0) >= 2
    ) {
      // Anti-clobber guard: a stale tab with fewer historical entries must not drop tracked history.
      const byId = new Map<string, TimeEntry>();
      for (const e of existing.entries) {
        byId.set(e.id, e);
      }
      for (const e of incoming.entries) {
        const prev = byId.get(e.id);
        if (!prev || (e.updatedAtMs ?? 0) >= (prev.updatedAtMs ?? 0)) {
          byId.set(e.id, e);
        }
      }
      const mergedEntries = Array.from(byId.values()).sort((a, b) => a.startMs - b.startMs);
      const existingMaxEntryMs = existing.entries.reduce(
        (mx, e) => Math.max(mx, e.updatedAtMs || e.endMs || 0),
        0
      );
      const incomingMaxEntryMs = incoming.entries.reduce(
        (mx, e) => Math.max(mx, e.updatedAtMs || e.endMs || 0),
        0
      );
      const catSet = new Set([...(incoming.categories || []), ...(existing.categories || [])]);
      winning = {
        ...incoming,
        entries: mergedEntries,
        categories: Array.from(catSet),
        categoryColors: {
          ...(existing.categoryColors || {}),
          ...(incoming.categoryColors || {}),
        },
        goalGroupColors: {
          ...(existing.goalGroupColors || {}),
          ...(incoming.goalGroupColors || {}),
        },
        active: existingMaxEntryMs > incomingMaxEntryMs ? existing.active : incoming.active,
      };
    } else {
      winning = incoming;
    }

    // Anti-clobber guards for Ideas, Idea folders, and Week Goals:
    // A stale tab/bundle without these fields (or an empty initial state) must never wipe them.
    if (existing && winning !== existing) {
      const existingIdeas = Array.isArray(existing.ideas) ? existing.ideas : [];
      const winningIdeas = Array.isArray(winning.ideas) ? winning.ideas : null;
      if (
        existingIdeas.length > 0 &&
        (winningIdeas === null || (existingIdeas.length >= 2 && winningIdeas.length === 0))
      ) {
        winning = { ...winning, ideas: existingIdeas };
      }

      const existingIdeaProjects = Array.isArray(existing.ideaProjects)
        ? existing.ideaProjects
        : [];
      const winningIdeaProjects = Array.isArray(winning.ideaProjects)
        ? winning.ideaProjects
        : null;
      if (
        existingIdeaProjects.length > 0 &&
        (winningIdeaProjects === null ||
          (existingIdeaProjects.length >= 2 && winningIdeaProjects.length === 0))
      ) {
        winning = { ...winning, ideaProjects: existingIdeaProjects };
      }

      const existingWeekGoals = Array.isArray(existing.weekGoals) ? existing.weekGoals : [];
      const winningWeekGoals = Array.isArray(winning.weekGoals) ? winning.weekGoals : null;
      if (
        existingWeekGoals.length > 0 &&
        (winningWeekGoals === null ||
          (existingWeekGoals.length >= 1 && winningWeekGoals.length === 0))
      ) {
        winning = { ...winning, weekGoals: existingWeekGoals };
      }

      if (
        existing.categorySubcategories &&
        Object.keys(existing.categorySubcategories).length > 0 &&
        !winning.categorySubcategories
      ) {
        winning = {
          ...winning,
          categorySubcategories: existing.categorySubcategories,
        };
      }
    }

    if (winning !== existing) {
      await writeRemoteState(winning);
    }

    return Response.json({ ok: true, state: winning }, { status: 200, headers });
  } catch (err) {
    return Response.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to save time tracker state',
      },
      { status: 500, headers }
    );
  }
}
