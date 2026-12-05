'use client';

import { useFormatter, useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import {
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useUserRoleHistory } from '@/lib/queries/users-admin';

export function UserRoleHistory({
  profileSlug,
  displayName,
  roleName,
  journalName,
}: {
  profileSlug: string;
  displayName: string;
  roleName: (slug: string) => string;
  journalName: (slug: string) => string;
}) {
  const t = useTranslations('JournalManagerUsers');
  const format = useFormatter();
  const history = useUserRoleHistory(profileSlug);
  const events = history.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t('roleHistory')}</DialogTitle>
        <DialogDescription>{displayName}</DialogDescription>
      </DialogHeader>

      {history.isPending ? (
        <p role="status" className="text-sm text-ink/70">
          {t('loading')}
        </p>
      ) : history.isError && !history.data ? (
        <div className="space-y-2">
          <p role="alert" className="text-sm text-ink/70">
            {t('roleHistoryError')}
          </p>
          <Button
            size="sm"
            variant="outline"
            onClick={() => void history.refetch()}
          >
            {t('retryLoad')}
          </Button>
        </div>
      ) : events.length === 0 ? (
        <p className="text-sm text-ink/70">{t('roleHistoryEmpty')}</p>
      ) : (
        <ol className="divide-y divide-ink/10">
          {events.map((event) => (
            <li key={event.id} className="py-3">
              <p className="text-sm font-semibold text-ink">
                {t(`roleHistoryAction.${event.action}`, {
                  role: roleName(event.roleSlug),
                })}
              </p>
              {event.journalId && (
                <p className="mt-1 text-sm text-ink/75">
                  {event.journalSlug
                    ? journalName(event.journalSlug)
                    : t('roleHistoryUnavailableJournal')}
                </p>
              )}
              <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-ink/60">
                <time dateTime={event.occurredAt}>
                  {format.dateTime(new Date(event.occurredAt), {
                    dateStyle: 'medium',
                    timeStyle: 'short',
                  })}
                </time>
                <span>
                  {event.actorName
                    ? event.source === 'invitation'
                      ? t('roleHistoryAcceptedBy', { name: event.actorName })
                      : event.actorName
                    : t(`roleHistorySource.${event.source}`)}
                </span>
              </div>
            </li>
          ))}
        </ol>
      )}

      {history.isFetchNextPageError && (
        <p role="alert" className="mt-2 text-sm text-ink/70">
          {t('roleHistoryError')}
        </p>
      )}
      <DialogFooter>
        {history.hasNextPage && (
          <Button
            variant="outline"
            loading={history.isFetchingNextPage}
            onClick={() => void history.fetchNextPage()}
          >
            {history.isFetchNextPageError
              ? t('retryLoad')
              : t('roleHistoryLoadMore')}
          </Button>
        )}
        <DialogClose asChild>
          <Button variant="secondary">{t('roleHistoryClose')}</Button>
        </DialogClose>
      </DialogFooter>
    </>
  );
}
