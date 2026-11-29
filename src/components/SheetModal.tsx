import React, { useEffect, useState } from 'react';
import { RefreshCw, X } from 'lucide-react';

interface SheetModalProps {
  open: boolean;
  initialUrl: string;
  categories: string[];
  loading: boolean;
  error: string | null;
  lastSyncMs: number | null;
  onClose: () => void;
  onSaveAndSync: (url: string) => Promise<{ ok: boolean; error?: string; count?: number }>;
}

export const SheetModal: React.FC<SheetModalProps> = ({
  open,
  initialUrl,
  categories,
  loading,
  error,
  lastSyncMs,
  onClose,
  onSaveAndSync,
}) => {
  const [urlInput, setUrlInput] = useState(initialUrl);
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setUrlInput(initialUrl);
      setFeedback(null);
    }
  }, [open, initialUrl]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const res = await onSaveAndSync(urlInput);
    if (res.ok) {
      setFeedback(`Loaded ${res.count ?? 0} categories from Google Sheet.`);
      window.setTimeout(() => {
        onClose();
      }, 650);
    }
  };

  return (
    <div className="tt-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="tt-sheet-title">
      <div className="tt-modal">
        <div className="tt-modal-header">
          <h2 id="tt-sheet-title" className="tt-modal-title">
            Google Sheet Categories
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

        <form onSubmit={handleSubmit} className="tt-modal-body">
          <p className="tt-modal-help">
            Paste your Google Sheet link (shared as <strong>Anyone with the link can view</strong>).
            Categories are read from the first column.
          </p>

          <label className="tt-label" htmlFor="tt-sheet-url-input">
            Google Sheet URL
          </label>
          <input
            id="tt-sheet-url-input"
            type="url"
            className="tt-input"
            placeholder="https://docs.google.com/spreadsheets/d/..."
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
            required
          />

          {error && (
            <div className="tt-error-banner" role="alert">
              <span>{error}</span>
            </div>
          )}

          {feedback && <div className="tt-success-banner">{feedback}</div>}

          <div className="tt-modal-preview">
            <div className="tt-label">
              Loaded Categories ({categories.length})
              {lastSyncMs ? ` · Synced ${new Date(lastSyncMs).toLocaleTimeString()}` : ''}
            </div>
            <div className="tt-chip-list">
              {categories.map((cat) => (
                <span key={cat} className="tt-category-chip">
                  {cat}
                </span>
              ))}
            </div>
          </div>

          <div className="tt-modal-footer">
            <button type="button" className="tt-btn-sm tt-btn-ghost" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="tt-btn-sm tt-btn-save" disabled={loading}>
              <RefreshCw size={14} className={loading ? 'tt-spin' : ''} />
              <span>{loading ? 'Loading…' : 'Load Categories'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
