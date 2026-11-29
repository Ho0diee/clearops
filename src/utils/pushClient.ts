export type PushClientState =
  | 'active'
  | 'ready'
  | 'ios-needs-homescreen'
  | 'denied'
  | 'unsupported';

export interface PushStatusInfo {
  state: PushClientState;
  deviceCount: number;
}

export function isIosDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  if (/iPhone|iPad|iPod/i.test(ua)) return true;
  return navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
}

export function isStandalonePwa(): boolean {
  if (typeof window === 'undefined') return false;
  const mq = window.matchMedia?.('(display-mode: standalone)')?.matches;
  const iosStandalone = (navigator as unknown as { standalone?: boolean }).standalone === true;
  return Boolean(mq || iosStandalone);
}

export function supportsWebPush(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

function getLocalTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/New_York';
  } catch {
    return 'America/New_York';
  }
}

function getDeviceLabel(): string {
  if (typeof navigator === 'undefined') return 'Device';
  const ua = navigator.userAgent || '';
  if (/iPhone/i.test(ua)) return isStandalonePwa() ? 'iPhone Home Screen' : 'iPhone Safari';
  if (/iPad/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) {
    return isStandalonePwa() ? 'iPad Home Screen' : 'iPad Safari';
  }
  if (/Android/i.test(ua)) return 'Android';
  if (/Mac/i.test(ua)) return 'Mac';
  if (/Windows/i.test(ua)) return 'Windows';
  return 'Web Device';
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i++) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export async function registerServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    return null;
  }
  try {
    return await navigator.serviceWorker.register('/sw.js', { scope: '/' });
  } catch {
    return null;
  }
}

export async function getPushStatus(): Promise<PushStatusInfo> {
  if (isIosDevice() && !isStandalonePwa()) {
    return { state: 'ios-needs-homescreen', deviceCount: 0 };
  }
  if (!supportsWebPush()) {
    return { state: 'unsupported', deviceCount: 0 };
  }
  if (Notification.permission === 'denied') {
    return { state: 'denied', deviceCount: 0 };
  }

  try {
    const reg = await registerServiceWorker();
    const sub = await reg?.pushManager.getSubscription();
    const qs = sub?.endpoint ? `?endpoint=${encodeURIComponent(sub.endpoint)}` : '';
    const resp = await fetch(`/api/push/subscribe${qs}`, { cache: 'no-store' });
    if (!resp.ok) {
      return { state: sub ? 'active' : 'ready', deviceCount: 0 };
    }
    const data = (await resp.json()) as {
      ok?: boolean;
      hasEndpoint?: boolean;
      deviceCount?: number;
    };
    const isActive = Boolean(sub && data.hasEndpoint);
    return {
      state: isActive ? 'active' : 'ready',
      deviceCount: data.deviceCount ?? 0,
    };
  } catch {
    return { state: 'ready', deviceCount: 0 };
  }
}

export async function syncExistingPushSubscription(): Promise<void> {
  if (!supportsWebPush() || Notification.permission !== 'granted') return;
  try {
    const reg = await registerServiceWorker();
    const sub = await reg?.pushManager.getSubscription();
    if (!sub) return;
    await fetch('/api/push/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        subscription: sub.toJSON(),
        timezone: getLocalTimezone(),
        deviceLabel: getDeviceLabel(),
      }),
    });
  } catch {
    /* ignore */
  }
}

export async function enableMorningPush(): Promise<{
  ok: boolean;
  message: string;
}> {
  if (isIosDevice() && !isStandalonePwa()) {
    return {
      ok: false,
      message: 'Tap Share -> Add to Home Screen on iPhone first to enable background alerts.',
    };
  }
  if (!supportsWebPush()) {
    return { ok: false, message: 'Push notifications are not supported on this browser.' };
  }

  try {
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') {
      return { ok: false, message: 'Notification permission was declined.' };
    }

    const reg = await registerServiceWorker();
    if (!reg) {
      return { ok: false, message: 'Could not register service worker.' };
    }

    const cfgResp = await fetch('/api/push/subscribe', { cache: 'no-store' });
    const cfg = (await cfgResp.json()) as { ok?: boolean; publicKey?: string };
    if (!cfgResp.ok || !cfg.publicKey) {
      return { ok: false, message: 'Push key is not configured on the server yet.' };
    }

    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(cfg.publicKey),
      });
    }

    const saveResp = await fetch('/api/push/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        subscription: sub.toJSON(),
        timezone: getLocalTimezone(),
        deviceLabel: getDeviceLabel(),
      }),
    });
    if (!saveResp.ok) {
      return { ok: false, message: 'Could not save device push subscription.' };
    }

    return { ok: true, message: 'Background alerts active.' };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'Could not enable alerts.',
    };
  }
}
