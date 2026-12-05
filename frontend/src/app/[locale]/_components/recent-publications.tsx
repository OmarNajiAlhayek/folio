'use client';

import { ArrowRight } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import { formatMediumDate } from '@/lib/format-date';
import {
  RECENT_PUBLICATIONS_LIMIT,
  useRecentPublications,
} from '@/lib/queries/publications';
import { Skeleton } from '@/components/ui/skeleton';
import { SkeletonBusyRegion } from '@/components/ui/skeleton-loading-status';

export function RecentPublications() {
  const t = useTranslations('Home.recent');
  const locale = useLocale();
  const { data, isPending, isError } = useRecentPublications();
  const items = data?.items ?? [];

  return (
    <section
      aria-labelledby="recent-publications-heading"
      className="mt-10 border-y border-ink/15 py-6 sm:mt-12"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
        <h2
          id="recent-publications-heading"
          className="font-serif text-2xl font-bold text-ink"
        >
          {t('heading')}
        </h2>
        <Link
          href="/publications"
          className="inline-flex min-h-11 items-center gap-2 rounded-sm text-sm font-semibold text-[#963c29] underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent dark:text-accent"
        >
          {t('viewAll')}
          <ArrowRight size={16} aria-hidden="true" className="rtl:rotate-180" />
        </Link>
      </div>
      {isPending ? (
        <SkeletonBusyRegion label={t('loading')} className="mt-3 space-y-3">
          <div className="divide-y divide-ink/10">
            {Array.from({ length: RECENT_PUBLICATIONS_LIMIT }, (_, index) => (
              <div key={index} className="space-y-2 py-3">
                <Skeleton className="h-5 w-3/4 max-w-md" />
                <Skeleton className="h-4 w-2/5 max-w-48" />
              </div>
            ))}
          </div>
        </SkeletonBusyRegion>
      ) : items.length ? (
        <ul className="mt-3 divide-y divide-ink/10">
          {items.map((item) => {
            const title =
              locale === 'ar' ? item.titleAr?.trim() || item.title : item.title;
            const journal =
              locale === 'ar' ? item.journal?.titleAr : item.journal?.titleEn;
            const date = formatMediumDate(item.publishedAt, locale);
            return (
              <li key={item.id}>
                <Link
                  href={
                    '/publications/' + encodeURIComponent(item.slug ?? item.id)
                  }
                  className="group flex min-h-14 items-start justify-between gap-4 rounded-md px-2 py-3 hover:bg-ink/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                >
                  <div className="min-w-0">
                    <p className="font-serif text-lg leading-snug font-semibold text-ink [overflow-wrap:anywhere] group-hover:underline group-hover:underline-offset-4">
                      <bdi>{title}</bdi>
                    </p>
                    {(journal || date) && (
                      <p className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm text-ink/75">
                        {journal && <bdi>{journal}</bdi>}
                        {date && (
                          <time dateTime={item.publishedAt ?? undefined}>
                            {date}
                          </time>
                        )}
                      </p>
                    )}
                  </div>
                  <ArrowRight
                    size={17}
                    aria-hidden="true"
                    className="mt-1 shrink-0 text-ink/75 rtl:rotate-180"
                  />
                </Link>
              </li>
            );
          })}
        </ul>
      ) : (
        <p role="status" className="mt-3 text-sm text-ink/75">
          {t(isError ? 'error' : 'empty')}
        </p>
      )}
    </section>
  );
}
