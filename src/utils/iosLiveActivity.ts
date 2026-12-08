import type { ActiveSession } from '../types/tracker.js';

interface WebKitMessageHandler {
  postMessage: (body: unknown) => void;
}

interface WebKitWindow extends Window {
  webkit?: {
    messageHandlers?: {
      liveActivity?: WebKitMessageHandler;
    };
  };
}

const MAX_PLAUSIBLE_AGE_MS = 18 * 60 * 60 * 1000; // 18 hours

let lastSentSignature = '';
let lastModeAndStart = '';
let debounceTimer: number | null = null;

function buildLiveActivityPayload(active: ActiveSession): Record<string, unknown> {
  const now = Date.now();
  if (active.mode === 'running') {
    // Guard against corrupted/ancient timestamps that would make the widget count forever
    if (
      !Number.isFinite(active.startedAtMs) ||
      active.startedAtMs > now + 5 * 60 * 1000 ||
      now - active.startedAtMs > MAX_PLAUSIBLE_AGE_MS
    ) {
      return { mode: 'idle' };
    }
    return {
      mode: 'running',
      category: active.category.trim() || 'Tracking',
      task: active.task.trim() || active.category.trim() || 'Active Task',
      startedAtMs: active.startedAtMs,
    };
  }

  if (active.mode === 'negative') {
    if (
      !Number.isFinite(active.stoppedAtMs) ||
      active.stoppedAtMs > now + 5 * 60 * 1000 ||
      now - active.stoppedAtMs > MAX_PLAUSIBLE_AGE_MS
    ) {
      return { mode: 'idle' };
    }
    return {
      mode: 'negative',
      category: 'Stopped',
      task: active.draftTask.trim() || 'Switch to next task',
      stoppedAtMs: active.stoppedAtMs,
    };
  }

  return { mode: 'idle' };
}

function sendPayloadNow(payload: Record<string, unknown>, force: boolean): void {
  if (typeof window === 'undefined') return;
  const handler = (window as WebKitWindow).webkit?.messageHandlers?.liveActivity;
  if (!handler || typeof handler.postMessage !== 'function') return;

  const signature = JSON.stringify(payload);
  if (!force && signature === lastSentSignature) return;
  lastSentSignature = signature;

  try {
    handler.postMessage(payload);
  } catch {
    /* ignore bridge errors */
  }
}

/**
 * Sends the active timer state to the native iOS WKWebView wrapper so Dynamic Island
 * and the Lock Screen Live Activity stay in sync with Start / Stop / Switch / Reset.
 * Mode or timestamp changes fire immediately (cancelling any queued text update so an
 * older keystroke can never race and resurrect a stopped task); typing edits debounce.
 */
export function syncIosLiveActivity(active: ActiveSession, force = false): void {
  if (typeof window === 'undefined') return;
  const handler = (window as WebKitWindow).webkit?.messageHandlers?.liveActivity;
  if (!handler || typeof handler.postMessage !== 'function') return;

  const payload = buildLiveActivityPayload(active);
  const modeAndStart =
    payload.mode === 'running'
      ? `running|${payload.startedAtMs}`
      : payload.mode === 'negative'
      ? `negative|${payload.stoppedAtMs}`
      : 'idle';

  const isStructuralChange = force || modeAndStart !== lastModeAndStart;
  lastModeAndStart = modeAndStart;

  if (debounceTimer !== null) {
    window.clearTimeout(debounceTimer);
    debounceTimer = null;
  }

  if (isStructuralChange) {
    sendPayloadNow(payload, force);
    return;
  }

  // Debounce text-only edits (typing task/category) so we don't spam concurrent native Tasks
  debounceTimer = window.setTimeout(() => {
    debounceTimer = null;
    sendPayloadNow(payload, false);
  }, 400);
}
