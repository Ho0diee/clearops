import { ownerModeEnabled } from '../_lib/intuitionOwnerSession.js';
import { handleCallback, send } from '@vercel/queue';
import {
  readMorningSentLog,
  readTrackerStateForPush,
  sendPushToAllDevices,
  writeMorningSentLog,
} from '../_lib/pushServer.js';

interface GoalReminderQueueMessage {
  kind?: string;
  dateIso?: string;
  goalId?: string;
  notifyAt?: string;
  notifyToken?: string;
  fireAtMs?: number;
}

const MAX_DELAY_SECONDS = 604800 - 3600;

export const POST = handleCallback<GoalReminderQueueMessage>(
  async (message) => {
    if (!message || message.kind !== 'goal-reminder') {
      return;
    }

    const { dateIso, goalId, notifyAt, notifyToken, fireAtMs } = message;
    if (!dateIso || !goalId || !notifyAt || !notifyToken || typeof fireAtMs !== 'number') {
      return;
    }

    const nowMs = Date.now();
    if (fireAtMs - nowMs > 60_000) {
      const remainingSec = Math.min(
        Math.max(1, Math.round((fireAtMs - nowMs) / 1000)),
        MAX_DELAY_SECONDS
      );
      const retentionSeconds = Math.min(604800, Math.max(3600, remainingSec + 3600));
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
          delaySeconds: remainingSec,
          retentionSeconds,
          idempotencyKey: `goal-hop-${dateIso}-${goalId}-${notifyToken}-${remainingSec}`,
        }
      );
      return;
    }

    const [trackerState, sentStore] = await Promise.all([
      readTrackerStateForPush(),
      readMorningSentLog(),
    ]);

    const list = trackerState?.dayGoals?.[dateIso] || [];
    const goal = list.find((g) => g.id === goalId);
    if (
      !goal ||
      (ownerModeEnabled() && goal.id.startsWith('sheet-inbox:')) ||
      goal.done ||
      goal.notifyAt !== notifyAt ||
      goal.notifyToken !== notifyToken
    ) {
      return;
    }

    const sentKey = `goal:${dateIso}:${goalId}:${notifyToken}`;
    if (sentStore.sent[sentKey]) {
      return;
    }

    const res = await sendPushToAllDevices({
      title: goal.group ? goal.group : 'Day Goal Reminder',
      body: goal.text,
      tag: `goal-${goal.id}`,
      url: `/?tab=goals&date=${dateIso}`,
    });

    if (res.sent > 0) {
      sentStore.sent[sentKey] = Date.now();
      await writeMorningSentLog(sentStore);
    }
  },
  {
    retry: (_error, metadata) => {
      if (metadata.deliveryCount > 3) {
        return { acknowledge: true };
      }
      return { afterSeconds: 30 };
    },
  }
);
