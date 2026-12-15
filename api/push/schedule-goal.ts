import { requireOwner } from '../_lib/intuitionOwnerSession.js';
import { send } from '@vercel/queue';
import { buildPushCorsHeaders } from '../_lib/pushServer.js';

interface ScheduleGoalInput {
  dateIso?: string;
  goalId?: string;
  notifyAt?: string;
  notifyToken?: string;
  fireAtMs?: number;
}

const MAX_DELAY_SECONDS = 604800 - 3600; // 6d 23h (inside Vercel Queues 7d retention)

export async function OPTIONS(request: Request): Promise<Response> {
  return new Response(null, { status: 204, headers: buildPushCorsHeaders(request) });
}

export async function POST(request: Request): Promise<Response> {
  const accessError = requireOwner(request);
  if (accessError) return accessError;
  const headers = buildPushCorsHeaders(request);
  try {
    const body = (await request.json()) as { items?: ScheduleGoalInput[] };
    const items = Array.isArray(body?.items) ? body.items : [];
    const nowMs = Date.now();
    let scheduled = 0;

    for (const item of items) {
      const dateIso = typeof item?.dateIso === 'string' ? item.dateIso.trim() : '';
      const goalId = typeof item?.goalId === 'string' ? item.goalId.trim() : '';
      const notifyAt = typeof item?.notifyAt === 'string' ? item.notifyAt.trim() : '';
      const notifyToken = typeof item?.notifyToken === 'string' ? item.notifyToken.trim() : '';
      const fireAtMs = Number(item?.fireAtMs);

      if (
        !/^\d{4}-\d{2}-\d{2}$/.test(dateIso) ||
        !goalId ||
        !/^\d{2}:\d{2}$/.test(notifyAt) ||
        !notifyToken ||
        !Number.isFinite(fireAtMs) ||
        fireAtMs <= nowMs - 30_000
      ) {
        continue;
      }

      const rawDelaySec = Math.max(0, Math.round((fireAtMs - nowMs) / 1000));
      const delaySeconds = Math.min(rawDelaySec, MAX_DELAY_SECONDS);
      const retentionSeconds = Math.min(604800, Math.max(3600, delaySeconds + 3600));

      await send(
        'push-alerts',
        {
          kind: 'goal-reminder',
          dateIso,
          goalId,
          notifyAt,
          notifyToken,
          fireAtMs,
        },
        {
          delaySeconds,
          retentionSeconds,
          idempotencyKey: `goal-${dateIso}-${goalId}-${notifyToken}`,
        }
      );
      scheduled += 1;
    }

    return Response.json({ ok: true, scheduled }, { status: 200, headers });
  } catch (err) {
    return Response.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to schedule goal notifications',
      },
      { status: 500, headers }
    );
  }
}
