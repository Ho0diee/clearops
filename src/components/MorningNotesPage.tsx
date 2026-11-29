import React, { useEffect, useState } from 'react';
import { Bell, BellOff } from 'lucide-react';
import type { MorningReminderSettings } from '../types/tracker';
import {
  enableMorningPush,
  getPushStatus,
  type PushStatusInfo,
} from '../utils/pushClient';
import {
  addDaysIso,
  formatCleanDate,
  getLocalDateIso,
} from '../utils/time';

export type MorningDayOffset = 'yesterday' | 'today' | 'tomorrow';

interface MorningNotesPageProps {
  initialDay?: MorningDayOffset;
  morningNotes: Record<string, string>;
  morningReminders: MorningReminderSettings;
  onChangeNote: (dateIso: string, text: string) => void;
  onUpdateReminders: (patch: Partial<MorningReminderSettings>) => void;
}

export const MorningNotesPage: React.FC<MorningNotesPageProps> = ({
  initialDay,
  morningNotes,
  morningReminders,
  onChangeNote,
  onUpdateReminders,
}) => {
  const [selectedDay, setSelectedDay] = useState<MorningDayOffset>(() => {
    if (initialDay) return initialDay;
    return new Date().getHours() >= 18 ? 'tomorrow' : 'today';
  });
  const [pushStatus, setPushStatus] = useState<PushStatusInfo>({
    state: 'ready',
    deviceCount: 0,
  });
  const [pushMessage, setPushMessage] = useState<string | null>(null);
  const [enablingPush, setEnablingPush] = useState(false);

  useEffect(() => {
    if (initialDay) {
      setSelectedDay(initialDay);
    }
  }, [initialDay]);

  useEffect(() => {
    let active = true;
    void getPushStatus().then((info) => {
      if (active) setPushStatus(info);
    });
    return () => {
      active = false;
    };
  }, []);

  const todayIso = getLocalDateIso();
  const targetDateIso =
    selectedDay === 'yesterday'
      ? addDaysIso(todayIso, -1)
      : selectedDay === 'tomorrow'
      ? addDaysIso(todayIso, 1)
      : todayIso;

  const noteText = morningNotes[targetDateIso] ?? '';
  const cleanDate = formatCleanDate(targetDateIso);

  const placeholderText =
    selectedDay === 'tomorrow'
      ? 'Write out what you want to do tomorrow morning...'
      : selectedDay === 'today'
      ? "Today's morning plan..."
      : "Yesterday's morning notes...";

  const handleEnablePush = async () => {
    setEnablingPush(true);
    setPushMessage(null);
    const res = await enableMorningPush();
    setEnablingPush(false);
    setPushMessage(res.message);
    if (res.ok) {
      const updated = await getPushStatus();
      setPushStatus(updated);
      if (!morningReminders.enabled) {
        onUpdateReminders({ enabled: true });
      }
    }
  };

  return (
    <div className="tt-page tt-morning-page">
      <div className="tt-morning-switcher" role="tablist" aria-label="Morning note day">
        <button
          type="button"
          role="tab"
          aria-selected={selectedDay === 'yesterday'}
          className={`tt-morning-seg ${selectedDay === 'yesterday' ? 'is-active' : ''}`}
          onClick={() => setSelectedDay('yesterday')}
        >
          Yesterday
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={selectedDay === 'today'}
          className={`tt-morning-seg ${selectedDay === 'today' ? 'is-active' : ''}`}
          onClick={() => setSelectedDay('today')}
        >
          Today
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={selectedDay === 'tomorrow'}
          className={`tt-morning-seg ${selectedDay === 'tomorrow' ? 'is-active' : ''}`}
          onClick={() => setSelectedDay('tomorrow')}
        >
          Tomorrow
        </button>
      </div>

      <header className="tt-morning-header">
        <h1 className="tt-morning-date">{cleanDate}</h1>
      </header>

      <div className="tt-morning-paper">
        <textarea
          aria-label={`Morning note for ${cleanDate}`}
          className="tt-morning-textarea"
          value={noteText}
          placeholder={placeholderText}
          onChange={(e) => onChangeNote(targetDateIso, e.target.value)}
        />
      </div>

      <section className="tt-morning-reminders" aria-label="Morning note notifications">
        <div className="tt-morning-rem-top">
          <button
            type="button"
            className={`tt-morning-toggle ${morningReminders.enabled ? 'is-on' : ''}`}
            onClick={() =>
              onUpdateReminders({ enabled: !morningReminders.enabled })
            }
          >
            {morningReminders.enabled ? <Bell size={14} /> : <BellOff size={14} />}
            <span>{morningReminders.enabled ? 'Alerts On' : 'Alerts Off'}</span>
          </button>

          {pushStatus.state === 'active' ? (
            <span className="tt-morning-push-badge is-active">
              <span className="tt-morning-push-dot" aria-hidden="true" />
              <span>Push Active</span>
            </span>
          ) : (
            <button
              type="button"
              className="tt-morning-enable-btn"
              disabled={enablingPush}
              onClick={() => void handleEnablePush()}
            >
              {enablingPush ? 'Enabling...' : 'Enable Alerts'}
            </button>
          )}
        </div>

        <div className="tt-morning-times">
          <label className="tt-morning-time-field">
            <span className="tt-morning-time-label">Write night before</span>
            <input
              type="time"
              className="tt-morning-time-input"
              value={morningReminders.nightTime}
              onChange={(e) =>
                e.target.value && onUpdateReminders({ nightTime: e.target.value })
              }
            />
          </label>

          <label className="tt-morning-time-field">
            <span className="tt-morning-time-label">Morning alert</span>
            <input
              type="time"
              className="tt-morning-time-input"
              value={morningReminders.morningTime}
              onChange={(e) =>
                e.target.value && onUpdateReminders({ morningTime: e.target.value })
              }
            />
          </label>
        </div>

        {(pushMessage || pushStatus.state === 'ios-needs-homescreen') && (
          <div className="tt-morning-hint">
            {pushMessage ||
              'On iPhone, add this page to your Home Screen (Share -> Add to Home Screen) so 10 PM & 6 AM notifications arrive reliably.'}
          </div>
        )}
      </section>
    </div>
  );
};
