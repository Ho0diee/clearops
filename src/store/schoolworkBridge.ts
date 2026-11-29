import React, { useEffect, useRef } from 'react';
import type { OpsState } from '../types/schema';
import type { SchoolDelayRecord, SyncTombstones } from './universalMerge';

interface BookmarkletHashPayload {
  courseId?: 'eco' | 'lit' | 'precalc' | 'physics';
  slideTitle?: string;
  slideUrl?: string;
  rawText?: string;
  ts?: number;
}

/**
 * Receives user-triggered 1-click bookmarklet payloads (`#schoolwork-sync=...`) directly on
 * https://airbnb710.com and sends them straight to Vercel `/api/schoolwork/run`, which adds
 * extracted assignments, due dates, and in-class items directly into each class folder in Ideas
 * (never touching or cluttering the calendar).
 */
export function useSchoolworkExtractorBridge(
  state: OpsState,
  setState: React.Dispatch<React.SetStateAction<OpsState>>,
  _tombstonesRef?: React.MutableRefObject<SyncTombstones | null>,
  _ohchsDelaysRef?: React.MutableRefObject<Record<string, SchoolDelayRecord>>,
  onCloudPullNeeded?: () => void
): void {
  const stateRef = useRef(state);
  stateRef.current = state;

  const processedHashSigRef = useRef<string | null>(null);
  const cloudPullRef = useRef(onCloudPullNeeded);
  cloudPullRef.current = onCloudPullNeeded;

  useEffect(() => {
    const processHashSync = async () => {
      const hash = window.location.hash || '';
      if (!hash.startsWith('#schoolwork-sync=')) return;

      const encoded = hash.slice('#schoolwork-sync='.length);
      window.history.replaceState({}, '', window.location.pathname + window.location.search);

      try {
        const parsed = JSON.parse(decodeURIComponent(encoded)) as BookmarkletHashPayload;
        if (!parsed?.rawText?.trim()) return;

        const sig = `${parsed.courseId || 'eco'}:${parsed.ts || 0}:${parsed.rawText.length}`;
        if (processedHashSigRef.current === sig) return;
        processedHashSigRef.current = sig;

        const courseLabel =
          parsed.courseId === 'lit'
            ? 'Lit'
            : parsed.courseId === 'precalc'
            ? 'Pre-Calc'
            : parsed.courseId === 'physics'
            ? 'Physics'
            : 'Eco';

        setState((prev) => ({
          ...prev,
          toastMessage: `Extracting ${courseLabel} into your class folder…`,
        }));

        const isLocalDev =
          window.location.hostname === 'localhost' ||
          window.location.hostname === '127.0.0.1';
        const apiUrl = isLocalDev
          ? 'https://airbnb710.com/api/schoolwork/run'
          : '/api/schoolwork/run';

        const resp = await fetch(apiUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'webhook-ingest',
            courseId: parsed.courseId || 'eco',
            slideTitle: parsed.slideTitle || `${courseLabel} Google Slide`,
            rawSlideText: parsed.rawText,
          }),
        });

        const data = (await resp.json()) as {
          ok?: boolean;
          addedCount?: number;
          updatedCount?: number;
          summary?: string;
          error?: string;
        };

        if (!resp.ok || !data.ok) {
          setState((prev) => ({
            ...prev,
            toastMessage: `Slide sync error: ${data.error || resp.statusText}`,
          }));
          return;
        }

        // Pull fresh cloud workspace straight into Intuition immediately
        cloudPullRef.current?.();
        window.setTimeout(() => {
          cloudPullRef.current?.();
        }, 900);

        setState((prev) => ({
          ...prev,
          toastMessage: `Synced ${courseLabel} (+${data.addedCount ?? 0} new) to your class folder`,
        }));
      } catch (err) {
        setState((prev) => ({
          ...prev,
          toastMessage:
            err instanceof Error
              ? `Slide sync error: ${err.message}`
              : 'Could not read slide bookmarklet payload',
        }));
      }
    };

    void processHashSync();
    const onHashChange = () => {
      void processHashSync();
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, [setState]);
}
