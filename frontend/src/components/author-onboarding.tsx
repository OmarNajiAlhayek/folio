'use client';

import { Suspense, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@/i18n/navigation';
import { GuideLink } from '@/components/guide-link';
import { Button } from '@/components/ui/button';
import { apiJson } from '@/lib/api';
import { queryKeys } from '@/lib/query-keys';
import { submissionStatusLabel } from '@/lib/submission-list-ui';

type AuthorSubmission = {
  id: string;
  slug: string | null;
  title: string;
  titleAr?: string | null;
  journal: { titleAr: string; titleEn: string } | null;
  status: string;
  revisionRound: number;
  awaitingCopyeditResponse: boolean;
  readyForProduction: boolean;
  productionStarted: boolean;
};

function nextAction(submission: AuthorSubmission) {
  switch (submission.status) {
    case 'draft':
      return 'draft';
    case 'revisions_requested':
      return 'revision';
    case 'copyediting':
      if (submission.awaitingCopyeditResponse) return 'copyeditResponse';
      if (submission.productionStarted) return 'production';
      return submission.readyForProduction ? 'productionReady' : 'copyediting';
    case 'submitted':
      return 'submitted';
    case 'under_review':
      return 'review';
    case 'accepted':
      return 'accepted';
    default:
      return null;
  }
}

function AuthorWelcome({
  userId,
  firstSubmission,
}: {
  userId: string;
  firstSubmission: boolean;
}) {
  const search = useSearchParams();
  const reopened = search.get('authorOnboarding') === '1';
  return (
    <AuthorWelcomePanel
      key={`${userId}:${reopened}`}
      userId={userId}
      reopened={reopened}
      firstSubmission={firstSubmission}
    />
  );
}

function AuthorWelcomePanel({
  userId,
  reopened,
  firstSubmission,
}: {
  userId: string;
  reopened: boolean;
  firstSubmission: boolean;
}) {
  const t = useTranslations('AuthorOnboarding');
  const storageKey = `folio:author-onboarding:${userId}`;
  const [dismissed, setDismissed] = useState(() => {
    if (reopened) return false;
    try {
      return localStorage.getItem(storageKey) === 'dismissed';
    } catch {
      return false;
    }
  });
  if ((!firstSubmission && !reopened) || dismissed) return null;

  function dismiss() {
    setDismissed(true);
    try {
      localStorage.setItem(storageKey, 'dismissed');
    } catch {}
    if (reopened) {
      const url = new URL(window.location.href);
      url.searchParams.delete('authorOnboarding');
      window.history.replaceState(window.history.state, '', url);
    }
  }

  return (
    <aside className="mb-5 flex flex-wrap items-start justify-between gap-3 rounded-xl border border-accent/20 bg-accent/5 p-4">
      <div>
        <h3 className="font-semibold text-ink">{t('welcome')}</h3>
        <p className="mt-1 text-sm text-ink/75">{t('welcomeBody')}</p>
        <GuideLink article="start-submission" />
      </div>
      <Button variant="secondary" size="sm" onClick={dismiss}>
        {t('dismiss')}
      </Button>
    </aside>
  );
}

export function AuthorOnboarding({ userId }: { userId: string }) {
  const t = useTranslations('AuthorOnboarding');
  const tStatus = useTranslations('Submissions');
  const locale = useLocale();
  const query = useQuery({
    queryKey: [...queryKeys.submissions(), 'author-next-actions', userId],
    queryFn: () =>
      apiJson<AuthorSubmission[]>('/submissions/author/next-actions'),
    retry: false,
  });
  const submissions = query.data ?? [];
  const ordered = submissions
    .flatMap((submission) => {
      const action = nextAction(submission);
      if (!action || !submission.slug) return [];
      const root = `/submissions/${encodeURIComponent(submission.slug)}`;
      const revisionRound = Math.max(1, submission.revisionRound ?? 0);
      const target =
        action === 'revision'
          ? `?reviewRound=${revisionRound}#review-rounds`
          : action === 'copyeditResponse'
            ? '#copyediting'
            : '';
      const priority = target ? 0 : action === 'draft' ? 1 : 2;
      const title =
        (locale === 'ar' && submission.titleAr) ||
        submission.title ||
        t('untitled');
      return [{ submission, action, priority, href: root + target, title }];
    })
    .sort((a, b) => a.priority - b.priority);

  return (
    <section
      id="author-next-actions"
      aria-labelledby="author-next-actions-title"
      className="mb-8 rounded-2xl border border-ink/10 bg-surface p-5 sm:p-6"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-x-4">
        <h2
          id="author-next-actions-title"
          className="font-serif text-2xl font-semibold text-ink"
        >
          {t('title')}
        </h2>
        <GuideLink article="track-manuscript" />
      </div>
      {query.isPending && (
        <p role="status" className="text-sm text-ink/70">
          {t('loading')}
        </p>
      )}
      {query.isError && (
        <div className="flex flex-wrap items-center gap-3">
          <p role="status" className="text-sm text-ink/75">
            {t('loadError')}
          </p>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => void query.refetch()}
          >
            {t('retry')}
          </Button>
        </div>
      )}
      {query.isSuccess && (
        <>
          <Suspense>
            <AuthorWelcome
              userId={userId}
              firstSubmission={submissions.length === 0}
            />
          </Suspense>
          {submissions.length === 0 ? (
            <Button asChild>
              <Link href="/submissions/new">{t('start')}</Link>
            </Button>
          ) : ordered.length === 0 ? (
            <p className="text-sm text-ink/75">
              {t('none')}{' '}
              <Link
                href="/submissions"
                className="font-medium text-accent underline"
              >
                {t('viewAll')}
              </Link>
            </p>
          ) : (
            <ul className="divide-y divide-ink/10">
              {ordered.map(({ submission, action, priority, href, title }) => (
                <li
                  key={submission.id}
                  data-author-action={action}
                  className="flex flex-wrap items-center justify-between gap-3 py-3"
                >
                  <div className="min-w-0">
                    <p
                      className="break-words font-semibold text-ink"
                      dir="auto"
                    >
                      {title}
                    </p>
                    <p className="flex flex-wrap gap-x-2 text-xs text-ink/65">
                      <span className="font-medium">
                        {submissionStatusLabel(submission.status, tStatus)}
                      </span>
                      {submission.journal && (
                        <span dir="auto">
                          {locale === 'ar'
                            ? submission.journal.titleAr
                            : submission.journal.titleEn}
                        </span>
                      )}
                    </p>
                    <p className="mt-1 text-sm text-ink/75">
                      {t(`actions.${action}`)}
                    </p>
                  </div>
                  <Button
                    asChild
                    size="sm"
                    variant={priority === 0 ? 'primary' : 'secondary'}
                  >
                    <Link
                      href={href}
                      aria-label={`${t(priority < 2 ? `links.${action}` : 'view')} · ${title}`}
                    >
                      {t(priority < 2 ? `links.${action}` : 'view')}
                    </Link>
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
