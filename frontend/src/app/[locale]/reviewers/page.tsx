'use client';

import { useState } from 'react';
import { Search } from 'lucide-react';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import { ApiErrorState } from '@/components/api-error-state';
import { PermissionRouteGate } from '@/components/PermissionRouteGate';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Pagination } from '@/components/ui/pagination';
import { SimpleSelect } from '@/components/ui/select';
import { LoadingCenter } from '@/components/ui/spinner';
import { Link } from '@/i18n/navigation';
import { EMPTY_STATE_CLS, PAGE_SHELL } from '@/lib/page-shell';
import {
  useJournalReviewer,
  useJournalReviewers,
  useReviewerJournals,
  type JournalReviewAssignment,
  type JournalReviewer,
} from '@/lib/queries/journal-reviewers';
import {
  assignmentStatusLabel,
  assignmentStatusPillClass,
} from '@/lib/submission-list-ui';
import { useApiErrorMessages } from '@/lib/use-api-error-messages';

type SelectedReviewer = {
  id: string;
  name: string;
  trigger: HTMLButtonElement;
};

function ReviewersError({ error, retry }: { error: Error; retry: () => void }) {
  const { resolve } = useApiErrorMessages();
  const t = useTranslations('ApiErrors');
  return (
    <ApiErrorState
      className="mt-4"
      message={resolve(error, t('serverError'))}
      error={error}
      onRetry={retry}
      retryLabel={t('retry')}
    />
  );
}

function ReviewersLoading() {
  const t = useTranslations('Common');
  return <LoadingCenter label={t('loading')} />;
}

function ReviewersPagination({
  result,
  onChange,
}: {
  result: { page: number; total: number; pageSize: number; items: unknown[] };
  onChange: (page: number) => void;
}) {
  const t = useTranslations('List');
  const tReviewers = useTranslations('JournalReviewers');
  if (!result.items.length && result.page > 1) {
    return (
      <Button className="mt-4" variant="outline" onClick={() => onChange(1)}>
        {tReviewers('firstPage')}
      </Button>
    );
  }
  return (
    <Pagination
      className="mt-4"
      page={result.page}
      pageCount={Math.ceil(result.total / result.pageSize)}
      onPageChange={onChange}
      labels={{
        nav: t('paginationLabel'),
        previous: t('prevPage'),
        next: t('nextPage'),
        pageOf: (page, totalPages) => t('pageOf', { page, totalPages }),
        goToPage: (page) => t('goToPage', { page }),
      }}
    />
  );
}

function AssignmentHistoryRow({
  assignment,
}: {
  assignment: JournalReviewAssignment;
}) {
  const t = useTranslations('JournalReviewers');
  const tAssignment = useTranslations('Assignments');
  const format = useFormatter();
  const dates = [
    { key: 'assignedAt', value: assignment.assignedAt },
    { key: 'responseDueAt', value: assignment.responseDueAt },
    { key: 'respondedAt', value: assignment.respondedAt },
    { key: 'reviewDueAt', value: assignment.reviewDueAt },
    { key: 'submittedAt', value: assignment.submittedAt },
  ] as const;
  return (
    <li className="space-y-3 py-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          {assignment.submissionSlug ? (
            <Link
              href={`/submissions/${assignment.submissionSlug}`}
              dir="auto"
              className="font-medium text-accent hover:underline"
            >
              {assignment.submissionTitle}
            </Link>
          ) : (
            <p dir="auto" className="font-medium">
              {assignment.submissionTitle}
            </p>
          )}
          <p className="text-sm text-ink/60">
            {t('round', { round: assignment.round + 1 })}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className={assignmentStatusPillClass(assignment.status)}>
            {assignmentStatusLabel(assignment.status, tAssignment)}
          </span>
          {assignment.overdue && (
            <span className="rounded-full bg-danger/10 px-2 py-1 text-xs font-medium text-danger">
              {t('overdue')}
            </span>
          )}
        </div>
      </div>
      <dl className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-5">
        {dates.map(({ key, value }) => (
          <div key={key}>
            <dt className="text-ink/60">{t(key)}</dt>
            <dd className="mt-1 font-medium">
              {value ? (
                <time dateTime={value}>
                  {format.dateTime(new Date(value), {
                    dateStyle: 'medium',
                    timeStyle: 'short',
                  })}
                </time>
              ) : (
                t('noData')
              )}
            </dd>
          </div>
        ))}
      </dl>
    </li>
  );
}

function ReviewerSummary({ reviewer }: { reviewer: JournalReviewer }) {
  const t = useTranslations('JournalReviewers');
  const tBrowser = useTranslations('ReviewerBrowser');
  const format = useFormatter();
  const { stats } = reviewer;
  const counts = [
    'invitations',
    'declined',
    'active',
    'overdue',
    'completed',
  ] as const;
  return (
    <dl className="my-4 grid grid-cols-2 gap-3 rounded-xl bg-paper/60 p-4 sm:grid-cols-4">
      {counts.map((key) => (
        <div key={key}>
          <dt className="text-xs text-ink/65">{t(key)}</dt>
          <dd className="text-lg font-semibold tabular-nums">
            {format.number(stats[key])}
          </dd>
        </div>
      ))}
      <div>
        <dt className="text-xs text-ink/65">{tBrowser('statTurnaround')}</dt>
        <dd className="text-lg font-semibold">
          {stats.avgDaysToComplete == null
            ? t('noData')
            : tBrowser('days', { days: stats.avgDaysToComplete })}
        </dd>
      </div>
      <div>
        <dt className="text-xs text-ink/65">{tBrowser('kpiOnTime')}</dt>
        <dd className="text-lg font-semibold">
          {stats.onTimeRate == null
            ? t('noData')
            : format.number(stats.onTimeRate, { style: 'percent' })}
        </dd>
      </div>
    </dl>
  );
}

function ReviewerHistoryDialog({
  slug,
  selected,
  close,
}: {
  slug: string;
  selected: SelectedReviewer;
  close: () => void;
}) {
  const [page, setPage] = useState(1);
  const result = useJournalReviewer(slug, selected.id, page);
  const t = useTranslations('JournalReviewers');
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent
        showClose
        className="max-h-[90dvh] w-[calc(100%-2rem)] max-w-3xl overflow-y-auto"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          selected.trigger.focus();
        }}
      >
        <DialogTitle dir="auto" className="pe-8">
          {selected.name}
        </DialogTitle>
        <DialogDescription>{t('history')}</DialogDescription>
        {result.isPending && <ReviewersLoading />}
        {result.isError && (
          <ReviewersError
            error={result.error}
            retry={() => void result.refetch()}
          />
        )}
        {result.isSuccess && (
          <>
            <ReviewerSummary reviewer={result.data.reviewer} />
            {result.data.history.items.length ? (
              <ul className="divide-y divide-ink/10">
                {result.data.history.items.map((assignment) => (
                  <AssignmentHistoryRow
                    key={assignment.assignmentId}
                    assignment={assignment}
                  />
                ))}
              </ul>
            ) : (
              <p className="py-4 text-sm text-ink/65">{t('emptyHistory')}</p>
            )}
            <ReviewersPagination
              result={result.data.history}
              onChange={setPage}
            />
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function JournalReviewerList({ slug }: { slug: string }) {
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<SelectedReviewer | null>(null);
  const result = useJournalReviewers(slug, search, page);
  const t = useTranslations('JournalReviewers');
  const format = useFormatter();
  const counts = ['active', 'overdue', 'completed'] as const;

  return (
    <section className="mt-5 space-y-4">
      <div className="relative max-w-md">
        <Search
          className="pointer-events-none absolute start-3.5 top-3 size-4 text-ink/45"
          aria-hidden
        />
        <Input
          type="search"
          aria-label={t('search')}
          placeholder={t('search')}
          maxLength={120}
          value={search}
          onChange={(event) => {
            setSearch(event.currentTarget.value);
            setPage(1);
          }}
        />
      </div>
      {result.isPending && <ReviewersLoading />}
      {result.isError && (
        <ReviewersError
          error={result.error}
          retry={() => void result.refetch()}
        />
      )}
      {result.isSuccess && (
        <>
          {result.data.items.length ? (
            <div className="overflow-x-auto rounded-xl border border-ink/10 bg-surface">
              <table className="w-full text-start text-sm">
                <caption className="sr-only">{t('title')}</caption>
                <thead className="border-b border-ink/10 bg-paper/60 text-xs text-ink/70">
                  <tr>
                    <th scope="col" className="p-3 text-start">
                      {t('reviewer')}
                    </th>
                    {counts.map((key) => (
                      <th key={key} scope="col" className="p-3 text-end">
                        {t(key)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-ink/10">
                  {result.data.items.map((reviewer) => (
                    <tr key={reviewer.id}>
                      <th scope="row" className="p-3 text-start font-normal">
                        <button
                          type="button"
                          aria-haspopup="dialog"
                          dir="auto"
                          className="font-semibold text-accent hover:underline"
                          onClick={(event) =>
                            setSelected({
                              id: reviewer.id,
                              name: reviewer.displayName,
                              trigger: event.currentTarget,
                            })
                          }
                        >
                          {reviewer.displayName}
                        </button>
                        <p dir="auto" className="break-all text-xs text-ink/65">
                          {reviewer.email}
                        </p>
                        {reviewer.affiliation && (
                          <p dir="auto" className="text-xs text-ink/65">
                            {reviewer.affiliation}
                          </p>
                        )}
                        <p className="mt-1 text-xs text-ink/65">
                          {t(
                            !reviewer.currentMember
                              ? 'formerMember'
                              : !reviewer.willingToReview
                                ? 'optedOut'
                                : reviewer.available
                                  ? 'available'
                                  : 'unavailable',
                          )}
                        </p>
                      </th>
                      {counts.map((key) => (
                        <td key={key} className="p-3 text-end tabular-nums">
                          {format.number(reviewer.stats[key])}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className={EMPTY_STATE_CLS}>
              {t(search.trim() ? 'emptySearch' : 'emptyList')}
            </p>
          )}
          <ReviewersPagination result={result.data} onChange={setPage} />
        </>
      )}
      {selected && (
        <ReviewerHistoryDialog
          slug={slug}
          selected={selected}
          close={() => setSelected(null)}
        />
      )}
    </section>
  );
}

function JournalReviewers() {
  const journals = useReviewerJournals();
  const locale = useLocale();
  const t = useTranslations('JournalReviewers');
  const [selectedSlug, setSelectedSlug] = useState('');
  const options = journals.data ?? [];
  const selected =
    options.find((journal) => journal.slug === selectedSlug) ?? options[0];
  const title = ({ titleAr, titleEn }: { titleAr: string; titleEn: string }) =>
    locale === 'ar' ? titleAr || titleEn : titleEn || titleAr;

  return (
    <main className={PAGE_SHELL}>
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-serif text-2xl font-semibold text-ink">
            {t('title')}
          </h1>
          {options.length === 1 && selected && (
            <p className="mt-1 text-sm text-ink/65" dir="auto">
              {title(selected)}
            </p>
          )}
        </div>
        {options.length > 1 && selected && (
          <SimpleSelect
            value={selected.slug}
            onValueChange={setSelectedSlug}
            aria-label={t('journal')}
            className="w-full sm:w-72"
            options={options.map((journal) => ({
              label: title(journal),
              value: journal.slug,
            }))}
          />
        )}
      </header>
      {journals.isPending && <ReviewersLoading />}
      {journals.isError && (
        <ReviewersError
          error={journals.error}
          retry={() => void journals.refetch()}
        />
      )}
      {journals.isSuccess && !selected && (
        <p className={EMPTY_STATE_CLS}>{t('emptyJournals')}</p>
      )}
      {selected && (
        <JournalReviewerList key={selected.slug} slug={selected.slug} />
      )}
    </main>
  );
}

export default function JournalReviewersPage() {
  return (
    <PermissionRouteGate>
      <JournalReviewers />
    </PermissionRouteGate>
  );
}
