'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import { useLocale } from 'next-intl';
import { findCurationArticles } from '@/lib/queries/search-curation';
import { cn } from '@/lib/utils';

const DEBOUNCE_MS = 250;

export type ArticleHit = {
  id: string;
  slug: string;
  title: string;
  titleAr?: string | null;
};

type Props = {
  /** Articles already selected (shown as chips below the input). */
  selected: ArticleHit[];
  onAdd: (article: ArticleHit) => void;
  onRemove: (slug: string) => void;
  journal?: string;
  label: string;
  placeholder: string;
  searchingLabel: string;
  noResultsLabel: string;
  failedLabel: string;
  removeLabel: (title: string) => string;
};

export function ArticlePicker({
  selected,
  onAdd,
  onRemove,
  journal,
  label,
  placeholder,
  searchingLabel,
  noResultsLabel,
  failedLabel,
  removeLabel,
}: Props) {
  const locale = useLocale();
  const titleOf = (article: ArticleHit) =>
    locale === 'ar'
      ? article.titleAr || article.title
      : article.title || article.titleAr || '';
  const listId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<ArticleHit[]>([]);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);

  const selectedSlugs = new Set(selected.map((a) => a.slug));

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) return;
    let active = true;
    const timer = window.setTimeout(async () => {
      try {
        const articles = await findCurationArticles(trimmed, journal);
        if (active) setHits(articles);
      } catch {
        if (active) setFailed(true);
      } finally {
        if (active) setLoading(false);
      }
    }, DEBOUNCE_MS);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [query, journal]);

  useEffect(() => {
    function onDown(e: MouseEvent) {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, []);

  const pick = (article: ArticleHit) => {
    if (!selectedSlugs.has(article.slug)) onAdd(article);
    inputRef.current?.focus();
    setQuery('');
    setHits([]);
    setOpen(false);
  };

  const showDropdown = open && query.trim().length >= 2;

  return (
    <div
      ref={rootRef}
      className="space-y-2"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && showDropdown) {
          event.preventDefault();
          inputRef.current?.focus();
          setOpen(false);
        }
      }}
    >
      {/* Search input */}
      <div className="relative">
        <div className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-ink/35">
          <Search className="size-4" aria-hidden />
        </div>
        <input
          ref={inputRef}
          type="search"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setHits([]);
            setFailed(false);
            setLoading(e.target.value.trim().length >= 2);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          placeholder={placeholder}
          autoComplete="off"
          aria-label={label}
          aria-controls={showDropdown ? listId : undefined}
          className="w-full rounded-xl border border-ink/15 dark:border-white/15 bg-paper/50 ps-9 pe-3 py-2 text-sm text-ink outline-hidden focus:border-accent focus:ring-2 focus:ring-accent/15"
        />
        {showDropdown && (
          <ul
            id={listId}
            className="absolute z-50 mt-1 max-h-64 w-full overflow-y-auto rounded-xl border border-ink/15 dark:border-white/15 bg-surface py-1 text-sm shadow-lg"
          >
            {loading ? (
              <li role="status" className="px-3 py-2 text-ink/50">
                {searchingLabel}
              </li>
            ) : failed ? (
              <li role="alert" className="px-3 py-2 text-danger">
                {failedLabel}
              </li>
            ) : hits.length === 0 ? (
              <li role="status" className="px-3 py-2 text-ink/50">
                {noResultsLabel}
              </li>
            ) : (
              hits.map((h) => {
                const already = selectedSlugs.has(h.slug);
                return (
                  <li key={h.slug}>
                    <button
                      type="button"
                      disabled={already}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => pick(h)}
                      className={cn(
                        'flex w-full flex-col gap-0.5 px-3 py-2 text-start transition-colors',
                        already
                          ? 'opacity-40 cursor-default'
                          : 'hover:bg-accent/8 hover:text-ink',
                      )}
                    >
                      <span className="truncate font-medium" dir="auto">
                        {titleOf(h)}
                      </span>
                    </button>
                  </li>
                );
              })
            )}
          </ul>
        )}
      </div>

      {/* Selected chips */}
      {selected.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {selected.map((a) => (
            <li
              key={a.slug}
              className="flex items-center gap-1.5 rounded-lg border border-accent/25 bg-accent/8 px-2.5 py-1 text-xs font-medium text-accent"
            >
              <span
                className="max-w-[18rem] truncate"
                dir="auto"
                title={titleOf(a)}
              >
                {titleOf(a)}
              </span>
              <button
                type="button"
                onClick={() => onRemove(a.slug)}
                className="shrink-0 text-accent/60 hover:text-accent leading-none"
                aria-label={removeLabel(titleOf(a))}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
