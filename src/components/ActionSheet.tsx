import React, { useEffect } from 'react';

export interface ActionSheetAction {
  label: string;
  icon?: React.ReactNode;
  danger?: boolean;
  onSelect: () => void;
}

interface ActionSheetProps {
  title: string;
  subtitle?: string;
  accentColor?: string;
  actions: ActionSheetAction[];
  onClose: () => void;
}

export const ActionSheet: React.FC<ActionSheetProps> = ({
  title,
  subtitle,
  accentColor,
  actions,
  onClose,
}) => {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      className="as-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="as-sheet" role="dialog" aria-modal="true" aria-label={title}>
        <div className="as-group">
          <div className="as-head">
            {accentColor && (
              <span className="as-dot" style={{ backgroundColor: accentColor }} aria-hidden="true" />
            )}
            <div className="as-head-text">
              <span className="as-title">{title}</span>
              {subtitle && <span className="as-sub">{subtitle}</span>}
            </div>
          </div>
          {actions.map((a) => (
            <button
              key={a.label}
              type="button"
              className={`as-action ${a.danger ? 'is-danger' : ''}`}
              onClick={() => {
                onClose();
                a.onSelect();
              }}
            >
              {a.icon && <span className="as-action-icon">{a.icon}</span>}
              <span>{a.label}</span>
            </button>
          ))}
        </div>
        <button type="button" className="as-cancel" onClick={onClose}>
          Cancel
        </button>
      </div>
    </div>
  );
};
