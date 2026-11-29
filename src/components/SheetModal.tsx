import React, { useEffect, useState } from 'react';
import { CheckCircle2, ExternalLink, Link2, RefreshCw, X } from 'lucide-react';
import type { SheetsAuthStatus } from '../types/tracker';
import { getLocalDateIso } from '../utils/time';

interface SheetModalProps {
  open: boolean;
  categoriesSheetUrl: string;
  dataSheetUrl: string;
  categories: string[];
  sheetsAuth: SheetsAuthStatus;
  loading: boolean;
  syncingData: boolean;
  error: string | null;
  lastCategoriesSyncMs: number | null;
  lastDataSyncMs: number | null;
  onClose: () => void;
  onSaveUrls: (urls: { sheetUrl: string; dataSheetUrl: string }) => void;
  onRefreshCategories: (
    url?: string
  ) => Promise<{ ok: boolean; error?: string; count?: number }>;
  onSyncTodayToSheet: (
    dateIso: string,
    overrideDataUrl?: string
  ) => Promise<{ ok: boolean; error?: string; createdTab?: boolean; rowCount?: number }>;
}

export const SheetModal: React.FC<SheetModalProps> = ({
  open,
  categoriesSheetUrl,
  dataSheetUrl,
  categories,
  sheetsAuth,
  loading,
  syncingData,
  error,
  lastCategoriesSyncMs,
  lastDataSyncMs,
  onClose,
  onSaveUrls,
  onRefreshCategories,
  onSyncTodayToSheet,
}) => {
  const [catUrlInput, setCatUrlInput] = useState(categoriesSheetUrl);
  const [dataUrlInput, setDataUrlInput] = useState(dataSheetUrl);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setCatUrlInput(categoriesSheetUrl);
      setDataUrlInput(dataSheetUrl);
      setFeedback(null);
      setLocalError(null);
    }
  }, [open, categoriesSheetUrl, dataSheetUrl]);

  if (!open) return null;

  const handleSaveAndSync = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setLocalError(null);

    onSaveUrls({
      sheetUrl: catUrlInput,
      dataSheetUrl: dataUrlInput,
    });

    const catRes = await onRefreshCategories(catUrlInput);
    if (!catRes.ok) {
      setLocalError(catRes.error || 'Could not load categories.');
      return;
    }

    if (sheetsAuth.connected) {
      const today = getLocalDateIso();
      const dataRes = await onSyncTodayToSheet(today, dataUrlInput);
      if (dataRes.ok) {
        setFeedback(
          `Synced ${catRes.count ?? 0} categories and ${dataRes.rowCount ?? 0} rows to "${today}" tab.`
        );
      } else {
        setFeedback(`Loaded ${catRes.count ?? 0} categories.`);
        setLocalError(dataRes.error || null);
      }
    } else {
      setFeedback(`Loaded ${catRes.count ?? 0} categories.`);
    }
  };

  return (
    <div
      className="tt-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="tt-sheet-title"
    >
      <div className="tt-modal">
        <div className="tt-modal-header">
          <h2 id="tt-sheet-title" className="tt-modal-title">
            Google Sheets Sync
          </h2>
          <button
            type="button"
            className="tt-action-icon"
            aria-label="Close"
            onClick={onClose}
          >
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSaveAndSync} className="tt-modal-body">
          <div className={`tt-auth-card ${sheetsAuth.connected ? 'is-connected' : ''}`}>
            <div className="tt-auth-row">
              <div>
                <div className="tt-auth-title">
                  {sheetsAuth.connected ? (
                    <>
                      <CheckCircle2 size={15} />
                      <span>Google Sheets Connected</span>
                    </>
                  ) : (
                    <span>Google Sheets Access Needed</span>
                  )}
                </div>
                <div className="tt-auth-sub">
                  {sheetsAuth.connected
                    ? sheetsAuth.email || 'Authorized for read & daily write'
                    : 'Tap once to let Intuition read Categories and write daily tabs.'}
                </div>
              </div>
              <a
                className="tt-btn-sm tt-btn-save"
                href="/api/schoolwork/oauth?action=start"
                style={{ textDecoration: 'none' }}
              >
                <Link2 size={13} />
                <span>{sheetsAuth.connected ? 'Reconnect' : 'Connect'}</span>
              </a>
            </div>
          </div>

          <div className="tt-field-group">
            <div className="tt-field-label-row">
              <label className="tt-label" htmlFor="tt-cat-sheet-input">
                Intution Categories (Column A)
              </label>
              <a
                className="tt-link-btn"
                href={catUrlInput}
                target="_blank"
                rel="noreferrer"
              >
                <span>Open</span>
                <ExternalLink size={12} />
              </a>
            </div>
            <input
              id="tt-cat-sheet-input"
              type="url"
              className="tt-input"
              value={catUrlInput}
              onChange={(e) => setCatUrlInput(e.target.value)}
              required
            />
          </div>

          <div className="tt-field-group">
            <div className="tt-field-label-row">
              <label className="tt-label" htmlFor="tt-data-sheet-input">
                Intution Data (Daily YYYY-MM-DD Tabs)
              </label>
              <a
                className="tt-link-btn"
                href={dataUrlInput}
                target="_blank"
                rel="noreferrer"
              >
                <span>Open</span>
                <ExternalLink size={12} />
              </a>
            </div>
            <input
              id="tt-data-sheet-input"
              type="url"
              className="tt-input"
              value={dataUrlInput}
              onChange={(e) => setDataUrlInput(e.target.value)}
              required
            />
          </div>

          {(localError || error) && (
            <div className="tt-error-banner" role="alert">
              <span>{localError || error}</span>
            </div>
          )}

          {feedback && <div className="tt-success-banner">{feedback}</div>}

          <div className="tt-modal-preview">
            <div className="tt-label">
              Categories ({categories.length})
              {lastCategoriesSyncMs
                ? ` · Pulled ${new Date(lastCategoriesSyncMs).toLocaleTimeString()}`
                : ''}
            </div>
            <div className="tt-chip-list">
              {categories.map((cat) => (
                <span key={cat} className="tt-category-chip">
                  {cat}
                </span>
              ))}
            </div>
            {lastDataSyncMs && (
              <div className="tt-meta-note">
                Last daily log sync: {new Date(lastDataSyncMs).toLocaleTimeString()}
              </div>
            )}
          </div>

          <div className="tt-modal-footer">
            <button type="button" className="tt-btn-sm tt-btn-ghost" onClick={onClose}>
              Close
            </button>
            <button
              type="submit"
              className="tt-btn-sm tt-btn-save"
              disabled={loading || syncingData}
            >
              <RefreshCw
                size={14}
                className={loading || syncingData ? 'tt-spin' : ''}
              />
              <span>
                {loading || syncingData ? 'Syncing…' : 'Sync Categories & Today'}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
