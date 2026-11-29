import { BlobNotFoundError, get, put } from '@vercel/blob';
import * as webpush from 'web-push';
import {
  DEFAULT_MORNING_REMINDERS,
  type DayGoalItem,
  type MorningReminderSettings,
  type TrackerState,
} from '../../src/types/tracker.js';

const VAPID_BLOB_PATH = 'intuition/vapid-keys-v1.json';
const SUBS_BLOB_PATH = 'timetrack/push-subscriptions-v1.json';
const LEGACY_SUBS_BLOB_PATH = 'intuition/push-subscriptions-v1.json';
const TRACKER_STATE_BLOB_PATH = 'timetrack/state-v1.json';
const SENT_LOG_BLOB_PATH = 'timetrack/morning-push-sent-v1.json';
const DEFAULT_TIMEZONE = 'America/New_York';

export interface VapidKeyStore {
  publicKey: string;
  privateKey: string;
  subject: string;
  createdAtMs: number;
}

export interface StoredPushSubscription {
  endpoint: string;
  expirationTime?: number | null;
  keys: {
    p256dh: string;
    auth: string;
  };
  deviceLabel?: string;
  timezone?: string;
  updatedAtMs: number;
}

export interface PushSubscriptionsStore {
  timezone: string;
  updatedAtMs: number;
  subscriptions: StoredPushSubscription[];
}

export interface MorningSentLogStore {
  sent: Record<string, number>;
}

export interface PushNotificationPayload {
  title: string;
  body: string;
  tag: string;
  url: string;
}

export interface MorningPushTrigger {
  key: string;
  payload: PushNotificationPayload;
}

export function buildPushCorsHeaders(request: Request): Record<string, string> {
  const origin = request.headers.get('origin') || '';
  const allowedOrigin =
    /^https:\/\/([a-z0-9-]+\.)?(airbnb710\.com|vercel\.app)$/i.test(origin) ||
    /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)
      ? origin
      : 'https://airbnb710.com';

  return {
    'Access-Control-Allow-Origin': allowedOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Cache-Control': 'no-store, no-cache, must-revalidate',
    Vary: 'Origin',
  };
}

async function readPrivateJson<T>(pathname: string): Promise<T | null> {
  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    return null;
  }
  try {
    const res = await get(pathname, {
      access: 'private',
      useCache: false,
    });
    if (!res || res.statusCode !== 200 || !res.stream) {
      return null;
    }
    const parsed = (await new Response(res.stream).json()) as T;
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch (err) {
    if (err instanceof BlobNotFoundError) return null;
    const msg = err instanceof Error ? err.message : String(err);
    if (/not\s*found|404|ENOENT/i.test(msg)) return null;
    throw err;
  }
}

async function writePrivateJson<T>(pathname: string, value: T): Promise<void> {
  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    return;
  }
  await put(pathname, JSON.stringify(value), {
    access: 'private',
    contentType: 'application/json',
    allowOverwrite: true,
    addRandomSuffix: false,
  });
}

export async function getOrCreateVapidKeys(): Promise<VapidKeyStore> {
  const envPublic = (process.env.VAPID_PUBLIC_KEY || '').trim();
  const envPrivate = (process.env.VAPID_PRIVATE_KEY || '').trim();
  const envSubject = (process.env.VAPID_SUBJECT || 'mailto:alerts@airbnb710.com').trim();
  if (envPublic && envPrivate) {
    return {
      publicKey: envPublic,
      privateKey: envPrivate,
      subject: envSubject,
      createdAtMs: Date.now(),
    };
  }

  const existing = await readPrivateJson<VapidKeyStore>(VAPID_BLOB_PATH);
  if (existing?.publicKey && existing?.privateKey) {
    return existing;
  }

  const generated = webpush.generateVAPIDKeys();
  const store: VapidKeyStore = {
    publicKey: generated.publicKey,
    privateKey: generated.privateKey,
    subject: envSubject,
    createdAtMs: Date.now(),
  };
  await writePrivateJson(VAPID_BLOB_PATH, store);
  return store;
}

export async function readSubscriptionsStore(): Promise<PushSubscriptionsStore> {
  const [existing, legacy] = await Promise.all([
    readPrivateJson<PushSubscriptionsStore>(SUBS_BLOB_PATH),
    readPrivateJson<PushSubscriptionsStore>(LEGACY_SUBS_BLOB_PATH),
  ]);

  const currentSubs = Array.isArray(existing?.subscriptions) ? [...existing.subscriptions] : [];
  const legacySubs = Array.isArray(legacy?.subscriptions) ? legacy.subscriptions : [];

  const result: PushSubscriptionsStore = {
    timezone: existing?.timezone || legacy?.timezone || DEFAULT_TIMEZONE,
    updatedAtMs: existing?.updatedAtMs || legacy?.updatedAtMs || 0,
    subscriptions: currentSubs,
  };

  if (legacySubs.length > 0) {
    const knownEndpoints = new Set(currentSubs.map((s) => s.endpoint));
    for (const sub of legacySubs) {
      if (sub?.endpoint && !knownEndpoints.has(sub.endpoint)) {
        knownEndpoints.add(sub.endpoint);
        result.subscriptions.push(sub);
      }
    }
    result.updatedAtMs = Date.now();

    await Promise.all([
      writePrivateJson(SUBS_BLOB_PATH, result),
      writePrivateJson<PushSubscriptionsStore>(LEGACY_SUBS_BLOB_PATH, {
        timezone: legacy?.timezone || DEFAULT_TIMEZONE,
        updatedAtMs: Date.now(),
        subscriptions: [],
      }),
    ]);
  }

  return result;
}

export async function upsertSubscription(
  sub: StoredPushSubscription
): Promise<PushSubscriptionsStore> {
  const store = await readSubscriptionsStore();
  const filtered = store.subscriptions.filter((s) => s.endpoint !== sub.endpoint);
  filtered.push(sub);
  const next: PushSubscriptionsStore = {
    timezone: sub.timezone || store.timezone || DEFAULT_TIMEZONE,
    updatedAtMs: Date.now(),
    subscriptions: filtered,
  };
  await writePrivateJson(SUBS_BLOB_PATH, next);
  return next;
}

export async function removeSubscription(endpoint: string): Promise<PushSubscriptionsStore> {
  const store = await readSubscriptionsStore();
  const next: PushSubscriptionsStore = {
    timezone: store.timezone || DEFAULT_TIMEZONE,
    updatedAtMs: Date.now(),
    subscriptions: store.subscriptions.filter((s) => s.endpoint !== endpoint),
  };
  await writePrivateJson(SUBS_BLOB_PATH, next);
  return next;
}

export async function readTrackerStateForPush(): Promise<TrackerState | null> {
  return readPrivateJson<TrackerState>(TRACKER_STATE_BLOB_PATH);
}

export async function readMorningSentLog(): Promise<MorningSentLogStore> {
  const existing = await readPrivateJson<MorningSentLogStore>(SENT_LOG_BLOB_PATH);
  return {
    sent: existing?.sent && typeof existing.sent === 'object' ? existing.sent : {},
  };
}

export async function writeMorningSentLog(store: MorningSentLogStore): Promise<void> {
  const cutoffMs = Date.now() - 14 * 86_400_000;
  const pruned: Record<string, number> = {};
  for (const [k, ts] of Object.entries(store.sent)) {
    if (typeof ts === 'number' && ts >= cutoffMs) {
      pruned[k] = ts;
    }
  }
  await writePrivateJson(SENT_LOG_BLOB_PATH, { sent: pruned });
}

export async function sendPushToAllDevices(
  payload: PushNotificationPayload
): Promise<{ sent: number; failed: number }> {
  const [vapid, store] = await Promise.all([
    getOrCreateVapidKeys(),
    readSubscriptionsStore(),
  ]);

  if (store.subscriptions.length === 0) {
    return { sent: 0, failed: 0 };
  }

  webpush.setVapidDetails(vapid.subject, vapid.publicKey, vapid.privateKey);
  const body = JSON.stringify(payload);

  let sent = 0;
  let failed = 0;
  const deadEndpoints = new Set<string>();

  await Promise.all(
    store.subscriptions.map(async (sub) => {
      try {
        await webpush.sendNotification(
          {
            endpoint: sub.endpoint,
            expirationTime: sub.expirationTime ?? null,
            keys: sub.keys,
          },
          body,
          { TTL: 3600, urgency: 'high' }
        );
        sent += 1;
      } catch (err) {
        failed += 1;
        const statusCode =
          typeof err === 'object' && err !== null && 'statusCode' in err
            ? Number((err as { statusCode?: number }).statusCode)
            : 0;
        if (statusCode === 404 || statusCode === 410) {
          deadEndpoints.add(sub.endpoint);
        }
      }
    })
  );

  if (deadEndpoints.size > 0) {
    const next: PushSubscriptionsStore = {
      timezone: store.timezone || DEFAULT_TIMEZONE,
      updatedAtMs: Date.now(),
      subscriptions: store.subscriptions.filter((s) => !deadEndpoints.has(s.endpoint)),
    };
    await writePrivateJson(SUBS_BLOB_PATH, next);
  }

  return { sent, failed };
}

function getLocalClockParts(nowDate: Date, timeZone: string): {
  dateIso: string;
  minutesOfDay: number;
} {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(nowDate);

  const get = (type: string) => parts.find((p) => p.type === type)?.value || '00';
  const year = get('year');
  const month = get('month');
  const day = get('day');
  const hour = Number(get('hour')) % 24;
  const minute = Number(get('minute'));

  return {
    dateIso: `${year}-${month}-${day}`,
    minutesOfDay: hour * 60 + minute,
  };
}

function parseHhMm(hhmm: string | undefined, fallback: string): {
  label: string;
  minutes: number;
} {
  const clean = typeof hhmm === 'string' && /^\d{2}:\d{2}$/.test(hhmm) ? hhmm : fallback;
  const [h, m] = clean.split(':').map(Number);
  return {
    label: clean,
    minutes: (h || 0) * 60 + (m || 0),
  };
}

function formatNotePreview(raw: string | undefined): string {
  const clean = (raw || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .join(' · ');
  if (!clean) return 'Open your morning notes to start the day.';
  return clean.length > 140 ? `${clean.slice(0, 137).trimEnd()}…` : clean;
}

export function evaluateMorningPushTriggers(params: {
  nowDate?: Date;
  timezone?: string;
  reminders?: MorningReminderSettings | null;
  morningNotes?: Record<string, string> | null;
  dayGoals?: Record<string, DayGoalItem[]> | null;
  sentLog?: Record<string, number> | null;
}): MorningPushTrigger[] {
  const {
    nowDate = new Date(),
    timezone = DEFAULT_TIMEZONE,
    reminders = DEFAULT_MORNING_REMINDERS,
    morningNotes = {},
    dayGoals = {},
    sentLog = {},
  } = params;

  const effectiveReminders = reminders ?? DEFAULT_MORNING_REMINDERS;
  if (!effectiveReminders.enabled) {
    return [];
  }

  const { dateIso, minutesOfDay } = getLocalClockParts(nowDate, timezone);
  const night = parseHhMm(effectiveReminders.nightTime, DEFAULT_MORNING_REMINDERS.nightTime);
  const morning = parseHhMm(
    effectiveReminders.morningTime,
    DEFAULT_MORNING_REMINDERS.morningTime
  );
  const sent = sentLog ?? {};

  const triggers: MorningPushTrigger[] = [];

  // Night reminder: fires within [nightMins, nightMins + 15)
  if (minutesOfDay >= night.minutes && minutesOfDay < night.minutes + 15) {
    const key = `${dateIso}:night:${night.label}`;
    if (!sent[key]) {
      triggers.push({
        key,
        payload: {
          title: 'Plan Tomorrow · Day Goals',
          body: 'Write down your goals for tomorrow.',
          tag: 'morning-plan-night',
          url: '/?tab=goals&day=tomorrow',
        },
      });
    }
  }

  // Morning reminder: fires within [morningMins, morningMins + 15)
  if (minutesOfDay >= morning.minutes && minutesOfDay < morning.minutes + 15) {
    const key = `${dateIso}:morning:${morning.label}`;
    if (!sent[key]) {
      const todayGoals = dayGoals?.[dateIso] || [];
      const openGoals = todayGoals.filter((g) => !g.done).map((g) => g.text);
      const goalSummarySource =
        openGoals.length > 0
          ? openGoals
          : todayGoals.map((g) => g.text);
      const preview =
        goalSummarySource.length > 0
          ? formatNotePreview(goalSummarySource.slice(0, 3).join('\n'))
          : formatNotePreview(morningNotes?.[dateIso]);
      triggers.push({
        key,
        payload: {
          title: 'Day Goals',
          body: preview,
          tag: 'morning-plan-am',
          url: '/?tab=goals&day=today',
        },
      });
    }
  }

  return triggers;
}
