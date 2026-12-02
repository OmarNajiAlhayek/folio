'use client';

import { useEffect, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { BookOpen, Search } from 'lucide-react';
import { tokenTexts } from '@folio/shared/text/search-normalize';
import { Link } from '@/i18n/navigation';
import { guideSections, type GuideArticle } from '@/lib/user-guide';
import { PAGE_SHELL } from '@/lib/page-shell';

export function GuideIndex({
  searchIndex,
}: {
  searchIndex: Record<GuideArticle, string>;
}) {
  const t = useTranslations('UserGuide');
  const locale = useLocale();
  const [query, setQuery] = useState('');
  const lastReportedQuery = useRef('');
  const terms = tokenTexts(query);
  const sections = Object.entries(guideSections)
    .map(([section, articles]) => ({
      section,
      articles: articles.filter((article) =>
        terms.every((term) => searchIndex[article].includes(term)),
      ),
    }))
    .filter(({ articles }) => articles.length > 0);
  const noResults = terms.length > 0 && sections.length === 0;
  const normalizedQuery = terms.join(' ');
  useEffect(() => {
    if (!noResults || normalizedQuery === lastReportedQuery.current) return;
    const timer = window.setTimeout(() => {
      lastReportedQuery.current = normalizedQuery;
      const params = new URLSearchParams({
        locale,
        event: 'search-no-results',
      });
      void fetch(`/api/guide-feedback?${params}`, { method: 'POST' }).catch(
        () => undefined,
      );
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [locale, noResults, normalizedQuery]);

  return (
    <main className={PAGE_SHELL}>
      <header className="rounded-2xl border border-accent/20 bg-surface px-6 py-8 sm:px-10">
        <BookOpen className="mb-4 size-7 text-accent" aria-hidden />
        <h1 className="font-serif text-3xl font-semibold text-ink sm:text-4xl">
          {t('title')}
        </h1>
        <p className="mt-2 text-ink/70">{t('intro')}</p>
        <label className="mt-6 block max-w-xl">
          <span className="sr-only">{t('search')}</span>
          <span className="flex items-center gap-3 rounded-xl border border-ink/20 bg-page px-4 focus-within:ring-2 focus-within:ring-accent">
            <Search className="size-5 shrink-0 text-ink/60" aria-hidden />
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t('search')}
              className="min-h-12 min-w-0 flex-1 bg-transparent text-ink outline-none"
            />
          </span>
        </label>
      </header>
      <div className="mt-8 space-y-8">
        {terms.length > 0 && (
          <p
            role="status"
            className={
              sections.length
                ? 'sr-only'
                : 'rounded-xl border border-ink/10 p-5 text-ink/75'
            }
          >
            {sections.length
              ? t('resultCount', {
                  count: sections.reduce(
                    (sum, { articles }) => sum + articles.length,
                    0,
                  ),
                })
              : t('noResults')}
          </p>
        )}
        {sections.map(({ section, articles }) => (
          <section key={section} aria-labelledby={`guide-${section}`}>
            <h2
              id={`guide-${section}`}
              className="mb-3 font-serif text-2xl font-semibold text-ink"
            >
              {t(`sections.${section}`)}
            </h2>
            <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {articles.map((article) => (
                <li key={article} className="h-full">
                  <Link
                    href={`/guide/${article}`}
                    className="block h-full rounded-xl border border-ink/10 bg-surface p-5 hover:border-accent/50"
                  >
                    <h3 className="font-semibold text-accent">
                      {t(`articles.${article}.title`)}
                    </h3>
                    <p className="mt-1 text-sm leading-relaxed text-ink/70">
                      {t(`articles.${article}.summary`)}
                    </p>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </main>
  );
}
