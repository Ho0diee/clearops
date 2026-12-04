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

let lastSentSignature = '';

/**
 * Sends the active timer state to the native iOS WKWebView wrapper (when running
 * inside the TestFlight / iOS app) so Dynamic Island and the Lock Screen Live Activity
 * stay in sync with Start / Stop / Switch / Reset. Safe no-op in regular browsers.
 */
export function syncIosLiveActivity(active: ActiveSession): void {
  if (typeof window === 'undefined') return;
  const handler = (window as WebKitWindow).webkit?.messageHandlers?.liveActivity;
  if (!handler || typeof handler.postMessage !== 'function') return;

  const payload =
    active.mode === 'running'
      ? {
          mode: 'running',
          category: active.category.trim() || 'Tracking',
          task: active.task.trim() || active.category.trim() || 'Active Task',
          startedAtMs: active.startedAtMs,
        }
      : active.mode === 'negative'
      ? {
          mode: 'negative',
          category: 'Stopped',
          task: active.draftTask.trim() || 'Switch to next task',
          stoppedAtMs: active.stoppedAtMs,
        }
      : {
          mode: 'idle',
        };

  const signature = JSON.stringify(payload);
  if (signature === lastSentSignature) return;
  lastSentSignature = signature;

  try {
    handler.postMessage(payload);
  } catch {
    /* ignore bridge errors */
  }
}
