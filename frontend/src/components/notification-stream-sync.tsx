'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { usePathname, useRouter } from '@/i18n/navigation';
import { useEffect, useRef } from 'react';
import { toast } from '@/lib/toast';
import {
  formatNotificationBody,
  formatNotificationTitle,
} from '@/lib/format-notification';
import { openNotificationStream } from '@/lib/notifications-stream';
import type { NotificationSsePayload } from '@/lib/notifications';
import { queryKeys } from '@/lib/query-keys';
import { useMe } from '@/lib/queries/auth';

const MAX_BACKOFF_MS = 30_000;

export function NotificationStreamSync() {
  const meQuery = useMe();
  const queryClient = useQueryClient();
  const t = useTranslations('Notifications');
  const pathname = usePathname();
  const pathnameRef = useRef(pathname);
  const router = useRouter();
  const backoffRef = useRef(1000);
  const esRef = useRef<EventSource | null>(null);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Kept in a ref so the long-lived SSE handler below reads the current path
  // without the stream being torn down and reconnected on every navigation.
  // Written in an effect, not during render — the handler only reads it
  // asynchronously, so commit-time is soon enough.
  useEffect(() => {
    pathnameRef.current = pathname;
  }, [pathname]);

  useEffect(() => {
    if (!meQuery.isSuccess || !meQuery.data) {
      return;
    }

    const userId = meQuery.data.id;
    let cancelled = false;

    const showToast = (payload: NotificationSsePayload) => {
      if (
        payload.type !== 'editor_invitation_cancelled' &&
        payload.href &&
        pathnameRef.current === payload.href
      ) {
        return;
      }
      const title = formatNotificationTitle(
        t,
        payload.titleKey,
        payload.params,
      );
      const description = formatNotificationBody(
        t,
        payload.bodyKey,
        payload.params,
      );
      toast.info(title, {
        id: payload.id,
        description: description ?? undefined,
        duration: 6000,
        action: {
          label: t('view'),
          onClick: () => {
            router.push(payload.href as '/');
          },
        },
      });
    };

    const connect = () => {
      if (cancelled) return;
      esRef.current?.close();
      const es = openNotificationStream({
        onConnected: (unreadCount) => {
          backoffRef.current = 1000;
          queryClient.setQueryData(queryKeys.notificationsUnread, {
            count: unreadCount,
          });
        },
        onNotification: (payload) => {
          if (
            payload.type === 'role_invitation_created' ||
            payload.type === 'editor_invitation_cancelled'
          ) {
            void queryClient.invalidateQueries({
              queryKey: queryKeys.roleInvitations(userId),
            });
          }
          queryClient.setQueryData<{ count: number }>(
            queryKeys.notificationsUnread,
            (old) => ({ count: (old?.count ?? 0) + 1 }),
          );
          // Lists only — unread-count is already patched above. Invalidating
          // `["notifications"]` used to refetch unread-count on every event.
          void queryClient.invalidateQueries({
            queryKey: ['notifications', 'list'],
          });
          showToast(payload);
        },
        onError: () => {
          es.close();
          if (cancelled) return;
          const delay = backoffRef.current;
          backoffRef.current = Math.min(delay * 2, MAX_BACKOFF_MS);
          reconnectTimerRef.current = setTimeout(connect, delay);
        },
      });
      esRef.current = es;
    };

    connect();

    return () => {
      cancelled = true;
      if (reconnectTimerRef.current) {
        clearTimeout(reconnectTimerRef.current);
      }
      esRef.current?.close();
      esRef.current = null;
    };
  }, [meQuery.isSuccess, meQuery.data, queryClient, router, t]);

  return null;
}
