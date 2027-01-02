import { useCallback, useEffect, useState, type ReactNode } from 'react';

export interface Notification {
  id: string;
  type: 'error' | 'warning' | 'info' | 'success';
  title: string;
  message?: string;
  action?: { label: string; onClick: () => void };
  ttl?: number;
}

export interface NotifyOptions {
  type?: Notification['type'];
  title: string;
  message?: string;
  action?: { label: string; onClick: () => void };
  ttl?: number;
}

let notificationCounter = 0;
const MAX_NOTIFICATIONS = 5;

/**
 * Tiny toast/notification stack. Errors auto-dismiss after 12s,
 * info/success after 5s. Click to dismiss early.
 */
export function useNotifications() {
  const [notifications, setNotifications] = useState<Notification[]>([]);

  const dismiss = useCallback((id: string) => {
    setNotifications(prev => prev.filter(n => n.id !== id));
  }, []);

  const notify = useCallback((opts: NotifyOptions): string => {
    const id = `notif-${++notificationCounter}`;
    const next: Notification = {
      id,
      type: opts.type || 'info',
      title: opts.title,
      message: opts.message,
      action: opts.action,
      ttl: opts.ttl,
    };
    setNotifications(prev => [...prev, next].slice(-MAX_NOTIFICATIONS));
    return id;
  }, []);

  return { notifications, notify, dismiss };
}

interface NotificationsProps {
  notifications: Notification[];
  onDismiss: (id: string) => void;
  /** Other cards for the same corner. They announce themselves. */
  children?: ReactNode;
}

export function Notifications({ notifications, onDismiss, children }: NotificationsProps) {
  return (
    <div className="notification-stack">
      {children}
      <div className="notification-live" role="status" aria-live="polite">
        {notifications.map(n => (
          <NotificationItem key={n.id} notification={n} onDismiss={onDismiss} />
        ))}
      </div>
    </div>
  );
}

function NotificationItem({ notification, onDismiss }: { notification: Notification; onDismiss: (id: string) => void }) {
  const ttl = notification.ttl
    ?? (notification.action ? 20000 : notification.type === 'error' ? 12000 : 5000);

  useEffect(() => {
    const timer = setTimeout(() => onDismiss(notification.id), ttl);
    return () => clearTimeout(timer);
  }, [notification.id, ttl, onDismiss]);

  return (
    <div className={`notification notification--${notification.type}`} role={notification.type === 'error' ? 'alert' : undefined}>
      <div className="notification-body">
        <div className="notification-title">{notification.title}</div>
        {notification.message && (
          <div className="notification-message">{notification.message}</div>
        )}
        {notification.action && (
          <button
            className="notification-action"
            onClick={(e) => {
              e.stopPropagation();
              notification.action!.onClick();
            }}
          >
            {notification.action.label}
          </button>
        )}
      </div>
      <button
        className="notification-close"
        onClick={() => onDismiss(notification.id)}
        aria-label="Dismiss"
      >
        &times;
      </button>
    </div>
  );
}
