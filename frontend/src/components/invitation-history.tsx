'use client';

import { useLocale, useTranslations } from 'next-intl';
import { formatSubmissionUpdatedAt } from '@/lib/submission-list-ui';
import type { JournalInvitationRecord } from '@/lib/users-admin';

export function InvitationHistory({
  records,
  roleName,
  expanded,
}: {
  records: JournalInvitationRecord[];
  roleName: (slug: string) => string;
  expanded?: boolean;
}) {
  const t = useTranslations('InvitationStatus');
  const locale = useLocale();
  if (!records.length) return null;
  return (
    <details
      open={expanded || undefined}
      className="mt-3 rounded-xl border border-ink/10 bg-surface p-3"
    >
      <summary className="cursor-pointer text-sm font-medium">
        {t('history')} ({records.length})
      </summary>
      <ul className="mt-2 divide-y divide-ink/10">
        {records.map((inv) => (
          <li key={inv.id} className="space-y-1 py-2 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium">
                {roleName(inv.roleSlug)}
                {inv.journal &&
                  ` · ${locale === 'ar' ? inv.journal.titleAr : inv.journal.titleEn}`}
              </span>
              <span className="rounded-md bg-ink/5 px-2 py-0.5 text-xs font-medium">
                {t(inv.status)}
              </span>
            </div>
            {inv.status === 'cancelled' && inv.cancellationReason && (
              <p className="text-xs text-ink/75">{t(inv.cancellationReason)}</p>
            )}
            <time
              className="text-xs text-ink/60"
              dateTime={inv.resolvedAt ?? inv.createdAt}
            >
              {formatSubmissionUpdatedAt(
                inv.resolvedAt ?? inv.createdAt,
                locale,
              )}
            </time>
          </li>
        ))}
      </ul>
    </details>
  );
}
