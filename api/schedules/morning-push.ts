import { ownerModeEnabled } from '../_lib/intuitionOwnerSession.js';
import { handleSchedule } from '@vercel/schedules';
import {
  evaluateMorningPushTriggers,
  readMorningSentLog,
  readSubscriptionsStore,
  readTrackerStateForPush,
  sendPushToAllDevices,
  writeMorningSentLog,
} from '../_lib/pushServer.js';

export const POST = handleSchedule(async (metadata) => {
  const [trackerState, subsStore, sentStore] = await Promise.all([
    readTrackerStateForPush(),
    readSubscriptionsStore(),
    readMorningSentLog(),
  ]);

  const timezone = subsStore.timezone || 'America/New_York';
  const triggers = evaluateMorningPushTriggers({
    nowDate: metadata.scheduledAt,
    timezone,
    reminders: trackerState?.morningReminders,
    morningNotes: trackerState?.morningNotes,
    dayGoals: trackerState?.dayGoals && ownerModeEnabled()
      ? Object.fromEntries(Object.entries(trackerState.dayGoals).map(([date, goals]) => [
          date, goals.filter((goal) => !goal.id.startsWith('sheet-inbox:')),
        ]))
      : trackerState?.dayGoals,
    sentLog: sentStore.sent,
  });

  if (triggers.length === 0) {
    return;
  }

  let updatedSent = false;
  for (const trigger of triggers) {
    const res = await sendPushToAllDevices(trigger.payload);
    if (res.sent > 0) {
      sentStore.sent[trigger.key] = Date.now();
      updatedSent = true;
    }
  }

  if (updatedSent) {
    await writeMorningSentLog(sentStore);
  }
});
