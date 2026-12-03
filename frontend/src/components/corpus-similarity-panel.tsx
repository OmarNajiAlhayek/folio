'use client';

import { useLocale, useTranslations } from 'next-intl';
import { ChevronDown, FileSearch } from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Link } from '@/i18n/navigation';
import { apiJson } from '@/lib/api';
import { Spinner } from '@/components/ui/spinner';
import { CollapsibleSection } from '@/components/ui/collapsible-section';
import { Button } from '@/components/ui/button';

export type CorpusSimilaritySource = {
  articleId: string;
  maxSimilarity: number;
  snippets: Array<{
    submissionSnippet: string;
    matchedSnippet: string;
    similarity: number;
  }>;
  publication?: { slug: string; title: string; titleAr: string | null };
  indexedOnly?: boolean;
};

export type WebSimilaritySource = {
  sourceUrl: string;
  maxSimilarity: number;
  snippets: Array<{
    querySnippet: string;
    matchedSnippet: string;
    similarity: number;
  }>;
};

type StageReport<T> = {
  enabled: boolean;
  threshold: number;
  matchCount: number;
  sources: T[];
  error?: string;
};

export type ExactMatchSpan = {
  submissionStartToken: number;
  submissionEndToken: number;
  submissionSnippet: string;
  matchedSnippet: string;
  tokenLength: number;
  quoted: boolean;
};

export type ExactMatchSource = {
  docId: string;
  sourceKind: string;
  title: string;
  sourceUrl: string;
  matchedTokens: number;
  overlapPercent: number;
  spans: ExactMatchSpan[];
  publication?: { slug: string; title: string; titleAr: string | null };
};

export type ExactMatchStage = {
  enabled: true;
  totalTokens: number;
  matchedTokens: number;
  overallPercent: number;
  quotedTokens: number;
  referenceTokensSkipped: number;
  sources: ExactMatchSource[];
  suppressedCount: number;
  error?: string;
};

export type CorpusSimilarityReport =
  | { status: 'unavailable' }
  | { status: 'no_text' }
  | {
      status: 'ok';
      local: StageReport<CorpusSimilaritySource> | null;
      web: StageReport<WebSimilaritySource> | null;
      exact?: ExactMatchStage | null;
    };

type AiJobResponse = {
  jobId: string;
  jobType: string;
  status: 'pending' | 'queued' | 'running' | 'completed' | 'failed';
  result?: CorpusSimilarityReport;
  errorMessage?: string | null;
  completedAt?: string | null;
};

type Props = {
  slug: string;
};

const POLL_MS = 1_500;
const POLL_MAX_MS = 600_000;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isImmediateReport(
  body: AiJobResponse | CorpusSimilarityReport,
): body is CorpusSimilarityReport {
  return 'status' in body && !('jobId' in body);
}

function formatLocalPercent(similarity: number): string {
  return `${Math.round(similarity * 100)}%`;
}

function formatWebPercent(similarity: number): string {
  return `${Math.round(similarity)}%`;
}

const TEXT_RETAINING_SOURCE_KINDS = new Set([
  'folio_submission',
  'back_catalog',
]);

/** Fingerprint-only or empty evidence → show as estimated, not verified quote. */
function isExactSourceEstimated(src: ExactMatchSource): boolean {
  if (!TEXT_RETAINING_SOURCE_KINDS.has(src.sourceKind)) return true;
  return src.spans.some((span) => !span.matchedSnippet?.trim());
}

/** Light fold so back_catalog / OAI twins of the same Arabic article collide. */
function foldExactTitle(title: string): string {
  return title
    .normalize('NFKC')
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '') // harakat + tatweel
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/[ىي]/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[^\p{L}\p{N}]+/gu, '')
    .toLowerCase();
}

/**
 * Drop estimated (fingerprint-only) sources when a verified sibling already
 * covers the same work. Lone estimated hits stay visible.
 */
function filterExactSourcesForDisplay(
  sources: ExactMatchSource[],
): ExactMatchSource[] {
  const verifiedKeys = new Set(
    sources
      .filter((src) => !isExactSourceEstimated(src))
      .map((src) => foldExactTitle(src.title))
      .filter(Boolean),
  );
  if (verifiedKeys.size === 0) return sources;
  return sources.filter((src) => {
    if (!isExactSourceEstimated(src)) return true;
    const key = foldExactTitle(src.title);
    return !key || !verifiedKeys.has(key);
  });
}

/**
 * Verbatim overlap bands. Deliberately stricter than the semantic stage: an
 * exact run is evidence rather than resemblance, so double digits already
 * warrants an editor's attention. Still advisory — never a verdict.
 */
function exactBadgeCls(percent: number): string {
  if (percent >= 20) {
    return 'font-mono text-xs font-semibold px-2 py-0.5 rounded-full text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/30';
  }
  if (percent >= 8) {
    return 'font-mono text-xs font-semibold px-2 py-0.5 rounded-full text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30';
  }
  return 'font-mono text-xs text-ink/55';
}

/** Text colors only — used for the overall hero figure, not the pill. */
function exactHeroCls(percent: number): string {
  if (percent >= 20) {
    return 'font-mono text-4xl font-semibold text-red-700 dark:text-red-300';
  }
  if (percent >= 8) {
    return 'font-mono text-4xl font-semibold text-amber-700 dark:text-amber-300';
  }
  return 'font-mono text-4xl font-semibold text-ink/55';
}

function exactCoverageSegmentCls(percent: number): string {
  if (percent >= 20) {
    return 'bg-red-600/70 dark:bg-red-400/60';
  }
  if (percent >= 8) {
    return 'bg-amber-500/70 dark:bg-amber-400/50';
  }
  return 'bg-ink/35';
}

function exactCoverageSegments(
  sources: ExactMatchSource[],
  totalTokens: number,
): { leftPct: number; widthPct: number }[] {
  if (totalTokens <= 0) return [];
  const out: { leftPct: number; widthPct: number }[] = [];
  for (const src of sources) {
    for (const span of src.spans) {
      const start = Math.max(0, span.submissionStartToken);
      const end = Math.max(start, span.submissionEndToken);
      const leftPct = Math.min(100, (start / totalTokens) * 100);
      const widthPct = Math.min(
        100 - leftPct,
        ((end - start) / totalTokens) * 100,
      );
      if (widthPct <= 0) continue;
      out.push({ leftPct, widthPct });
    }
  }
  return out;
}

function localSimilarityBadgeCls(
  similarity: number,
  threshold: number,
): string {
  if (similarity >= threshold) {
    return 'font-mono text-xs font-semibold px-2 py-0.5 rounded-full text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/30';
  }
  if (similarity >= threshold * 0.7) {
    return 'font-mono text-xs font-semibold px-2 py-0.5 rounded-full text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30';
  }
  return 'font-mono text-xs text-ink/55';
}

function webSimilarityBadgeCls(similarity: number, threshold: number): string {
  if (similarity >= threshold) {
    return 'font-mono text-xs font-semibold px-2 py-0.5 rounded-full text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/30';
  }
  if (similarity >= threshold * 0.7) {
    return 'font-mono text-xs font-semibold px-2 py-0.5 rounded-full text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30';
  }
  return 'font-mono text-xs text-ink/55';
}

export function CorpusSimilarityPanel({ slug }: Props) {
  const t = useTranslations('SubmissionDetail');
  const tCommon = useTranslations('Common');
  const locale = useLocale();
  const headingId = useId();
  const reportId = useId();
  const [expanded, setExpanded] = useState(false);
  const [activity, setActivity] = useState<'loading' | 'checking' | null>(null);
  const loading = activity !== null;
  const [report, setReport] = useState<CorpusSimilarityReport | null>(null);
  const [checkedAt, setCheckedAt] = useState<string | null>(null);
  const [error, setError] = useState('');
  const pollAbortRef = useRef<AbortController | null>(null);

  const applyReport = useCallback(
    (data: CorpusSimilarityReport | null, completedAt?: string | null) => {
      setReport(data);
      setCheckedAt(completedAt ?? new Date().toISOString());
    },
    [],
  );

  const pollJobUntilDone = useCallback(
    async (jobId: string, signal: AbortSignal) => {
      const started = Date.now();
      while (!signal.aborted) {
        const job = await apiJson<AiJobResponse>(
          `/submissions/${encodeURIComponent(slug)}/corpus-similarity/jobs/${encodeURIComponent(jobId)}`,
          { signal },
        );
        if (job.status === 'completed' && job.result) {
          applyReport(job.result, job.completedAt);
          return;
        }
        if (job.status === 'failed') {
          throw new Error(job.errorMessage ?? 'job_failed');
        }
        if (Date.now() - started >= POLL_MAX_MS) {
          throw new Error('timeout');
        }
        await sleep(POLL_MS);
      }
    },
    [slug, applyReport],
  );

  const load = useCallback(async () => {
    pollAbortRef.current?.abort();
    const controller = new AbortController();
    pollAbortRef.current = controller;

    setActivity('loading');
    setError('');
    try {
      const latest = await apiJson<AiJobResponse | null>(
        `/submissions/${encodeURIComponent(slug)}/corpus-similarity/jobs/latest`,
        { signal: controller.signal },
      );
      if (
        latest &&
        (latest.status === 'pending' ||
          latest.status === 'queued' ||
          latest.status === 'running')
      ) {
        setActivity('checking');
        await pollJobUntilDone(latest.jobId, controller.signal);
        return;
      }
      if (latest?.status === 'completed' && latest.result) {
        applyReport(latest.result, latest.completedAt);
        return;
      }
    } catch {
      if (controller.signal.aborted) return;
      setError(t('corpusSimilarityLoadFailed'));
    } finally {
      if (!controller.signal.aborted) {
        setActivity(null);
      }
    }
  }, [slug, t, applyReport, pollJobUntilDone]);

  const runCheck = useCallback(async () => {
    pollAbortRef.current?.abort();
    const controller = new AbortController();
    pollAbortRef.current = controller;

    setActivity('checking');
    setError('');
    setReport(null);
    setCheckedAt(null);
    try {
      const started = await apiJson<AiJobResponse | CorpusSimilarityReport>(
        `/submissions/${encodeURIComponent(slug)}/corpus-similarity/jobs`,
        { method: 'POST', signal: controller.signal },
      );
      if (isImmediateReport(started)) {
        applyReport(started);
        return;
      }
      await pollJobUntilDone(started.jobId, controller.signal);
    } catch {
      if (controller.signal.aborted) return;
      setError(t('corpusSimilarityLoadFailed'));
    } finally {
      if (!controller.signal.aborted) {
        setActivity(null);
      }
    }
  }, [slug, t, applyReport, pollJobUntilDone]);

  useEffect(() => {
    return () => {
      pollAbortRef.current?.abort();
    };
  }, []);

  const onToggle = () => {
    const next = !expanded;
    setExpanded(next);
    if (next && report === null && !loading) {
      void load();
    }
  };

  const localStage = report?.status === 'ok' ? report.local : null;
  const webStage = report?.status === 'ok' ? report.web : null;
  const exactStage = report?.status === 'ok' ? (report.exact ?? null) : null;
  const hasReportStages =
    localStage != null || webStage != null || exactStage != null;
  const exactSourcesForDisplay =
    exactStage != null ? filterExactSourcesForDisplay(exactStage.sources) : [];
  const exactCoverage =
    exactStage != null && exactStage.totalTokens > 0
      ? exactCoverageSegments(exactSourcesForDisplay, exactStage.totalTokens)
      : [];
  const hasLocalMatches = localStage != null && localStage.sources.length > 0;
  const hasWebMatches = webStage != null && webStage.sources.length > 0;
  const hasExactMatches =
    exactStage != null &&
    exactSourcesForDisplay.length > 0 &&
    exactStage.error !== 'unreadable_submission';
  const allClear =
    report?.status === 'ok' &&
    hasReportStages &&
    !hasLocalMatches &&
    !hasWebMatches &&
    !hasExactMatches &&
    !localStage?.error &&
    !webStage?.error &&
    !exactStage?.error;

  const checkedAtLabel = checkedAt
    ? t('corpusSimilarityCheckedAt', {
        time: new Date(checkedAt).toLocaleString(locale, {
          dateStyle: 'medium',
          timeStyle: 'short',
        }),
      })
    : null;

  return (
    <section
      aria-labelledby={headingId}
      data-testid="corpus-similarity-panel"
      className="min-w-0 rounded-2xl border border-ink/10 bg-surface p-4 shadow-xs sm:p-6 dark:border-white/10"
    >
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent/10 text-accent">
            <FileSearch aria-hidden="true" className="size-5" />
          </div>
          <div className="min-w-0">
            <h2
              id={headingId}
              className="font-serif text-lg font-semibold text-ink"
            >
              {t('corpusSimilarityTitle')}
            </h2>
            <p className="mt-1 text-sm leading-relaxed text-ink/70">
              {t('corpusSimilarityDisclaimer')}
            </p>
          </div>
        </div>
        <Button
          type="button"
          variant="outline"
          data-testid="corpus-similarity-toggle"
          onClick={onToggle}
          className="min-h-11 w-full shrink-0 gap-2 sm:w-auto"
          aria-expanded={expanded}
          aria-controls={reportId}
        >
          {t(expanded ? 'corpusSimilarityHide' : 'corpusSimilarityOpen')}
          <ChevronDown
            aria-hidden="true"
            className={expanded ? 'size-4 rotate-180' : 'size-4'}
          />
        </Button>
      </div>

      <CollapsibleSection
        id={reportId}
        open={expanded}
        slide={false}
        contentClassName="mt-4 space-y-4 border-t border-ink/10 pt-4 dark:border-white/10"
      >
        {loading && (
          <div
            role="status"
            data-testid="corpus-similarity-loading"
            className="flex items-center gap-2 text-sm text-ink/60"
          >
            <Spinner className="size-4" />
            {t(
              activity === 'checking'
                ? 'corpusSimilarityChecking'
                : 'corpusSimilarityLoading',
            )}
          </div>
        )}

        {error && (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p role="alert" className="text-sm text-red-700 dark:text-red-300">
              {error}
            </p>
            <Button type="button" variant="outline" onClick={() => void load()}>
              {tCommon('retry')}
            </Button>
          </div>
        )}

        {!loading && !error && report === null && (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-ink/70">{t('corpusSimilarityNotRun')}</p>
            <Button
              type="button"
              data-testid="corpus-similarity-start"
              onClick={() => void runCheck()}
            >
              {t('corpusSimilarityStart')}
            </Button>
          </div>
        )}

        {!loading &&
          !error &&
          (report?.status === 'unavailable' ||
            (report?.status === 'ok' && !hasReportStages)) && (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p
                role="status"
                data-testid="corpus-similarity-unavailable"
                className="text-sm text-ink/65"
              >
                {t('corpusSimilarityUnavailable')}
              </p>
              <Button
                type="button"
                variant="outline"
                onClick={() => void runCheck()}
              >
                {tCommon('retry')}
              </Button>
            </div>
          )}

        {!loading && !error && report?.status === 'no_text' && (
          <p
            role="status"
            data-testid="corpus-similarity-no-text"
            className="text-sm text-ink/65"
          >
            {t('corpusSimilarityNoText')}
          </p>
        )}

        {!loading && !error && allClear && (
          <p
            role="status"
            data-testid="corpus-similarity-clear"
            className="rounded-xl bg-accent/5 px-4 py-3 text-sm text-ink/80"
          >
            {t('corpusSimilarityClear')}
          </p>
        )}

        {!loading && !error && report?.status === 'ok' && hasReportStages && (
          <div data-testid="corpus-similarity-result" className="space-y-6">
            {checkedAtLabel && (
              <p
                data-testid="corpus-similarity-checked-at"
                className="text-xs text-ink/45"
              >
                {checkedAtLabel}
              </p>
            )}

            {exactStage?.error && (
              <p className="text-sm text-amber-800 dark:text-amber-200">
                {exactStage.error === 'unreadable_submission'
                  ? t('corpusSimilarityExactUnreadable')
                  : t('corpusSimilarityExactError')}
              </p>
            )}
            {exactStage != null && !exactStage.error && (
              <section
                data-testid="corpus-similarity-exact-section"
                className="space-y-4 rounded-xl border border-ink/10 bg-paper/40 p-3 sm:p-4 dark:border-white/10"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <h3 className="text-sm font-semibold text-ink">
                    {t('corpusSimilarityExactTitle')}
                  </h3>
                  <div className="flex flex-col items-end leading-none">
                    <span className={exactHeroCls(exactStage.overallPercent)}>
                      {locale === 'ar'
                        ? `${exactStage.overallPercent.toFixed(1)}٪`
                        : `${exactStage.overallPercent.toFixed(1)}%`}
                    </span>
                    <span className="mt-1 text-xs text-ink/55">
                      {t('corpusSimilarityExactOverallLabel')}
                    </span>
                  </div>
                </div>
                <p className="text-xs text-ink/60">
                  {t('corpusSimilarityExactExplainer', {
                    total: exactStage.totalTokens,
                    matched: exactStage.matchedTokens,
                  })}
                  {exactStage.referenceTokensSkipped > 0 &&
                    ` ${t('corpusSimilarityExactReferencesSkipped', {
                      tokens: exactStage.referenceTokensSkipped,
                    })}`}
                  {exactStage.quotedTokens > 0 &&
                    ` ${t('corpusSimilarityExactQuoted', {
                      tokens: exactStage.quotedTokens,
                    })}`}
                </p>
                {exactCoverage.length > 0 && (
                  <div
                    aria-hidden
                    className="relative h-2 w-full overflow-hidden rounded-sm bg-ink/10"
                  >
                    {exactCoverage.map((seg, i) => (
                      <div
                        key={i}
                        className={`absolute inset-y-0 ${exactCoverageSegmentCls(exactStage.overallPercent)}`}
                        style={{
                          insetInlineStart: `${seg.leftPct}%`,
                          width: `${seg.widthPct}%`,
                        }}
                      />
                    ))}
                  </div>
                )}
                {exactSourcesForDisplay.length === 0 && (
                  <p className="text-sm text-ink/65">
                    {t('corpusSimilarityExactClear')}
                  </p>
                )}
                {exactSourcesForDisplay.length > 0 && (
                  <ul className="space-y-4">
                    {exactSourcesForDisplay.map((src) => {
                      const pubTitle =
                        locale === 'ar' && src.publication?.titleAr
                          ? src.publication.titleAr
                          : src.publication?.title;
                      return (
                        <li
                          key={src.docId}
                          data-testid="corpus-similarity-exact-source"
                          className="rounded-md border border-ink/10 bg-surface/80 p-3 dark:border-white/10"
                        >
                          <div className="flex flex-wrap items-baseline justify-between gap-2">
                            {src.publication?.slug ? (
                              <Link
                                href={`/publications/${src.publication.slug}`}
                                className="min-w-0 wrap-anywhere text-sm font-semibold text-accent hover:underline"
                              >
                                {pubTitle ?? src.publication.slug}
                              </Link>
                            ) : src.sourceUrl ? (
                              <a
                                href={src.sourceUrl}
                                target="_blank"
                                rel="noreferrer noopener"
                                dir="auto"
                                className="min-w-0 wrap-anywhere text-sm font-semibold text-accent hover:underline"
                              >
                                {src.title || src.sourceUrl}
                              </a>
                            ) : (
                              <span
                                dir="auto"
                                className="min-w-0 wrap-anywhere text-sm font-semibold text-ink"
                              >
                                {src.title || src.docId}
                              </span>
                            )}
                            <span className={exactBadgeCls(src.overlapPercent)}>
                              {t('corpusSimilarityExactSourceOverlap', {
                                percent: src.overlapPercent.toFixed(1),
                                tokens: src.matchedTokens,
                              })}
                            </span>
                          </div>
                          <p className="mt-1 text-[11px] text-ink/50">
                            {isExactSourceEstimated(src)
                              ? t('corpusSimilarityExactEstimated')
                              : t('corpusSimilarityExactVerified')}
                          </p>
                          <ul className="mt-3 space-y-3">
                            {src.spans.map((span, i) => (
                              <li
                                key={i}
                                className="space-y-2 border-t border-ink/10 pt-3"
                              >
                                <p className="text-xs font-medium text-ink/65">
                                  {t('corpusSimilarityExactSpanLength', {
                                    tokens: span.tokenLength,
                                  })}
                                  {span.quoted &&
                                    ` · ${t('corpusSimilarityExactQuotedSpan')}`}
                                </p>
                                <div className="flex flex-wrap gap-2">
                                  <div className="min-w-0 flex-[1_1_16rem] rounded-lg bg-paper p-3">
                                    <p className="text-xs font-semibold text-ink/70">
                                      {t('corpusSimilarityExactInSubmission')}
                                    </p>
                                    <p
                                      dir="auto"
                                      className="mt-1 wrap-anywhere font-serif text-sm leading-relaxed text-ink/85"
                                    >
                                      {span.submissionSnippet}
                                    </p>
                                  </div>
                                  {span.matchedSnippet?.trim() && (
                                    <div className="min-w-0 flex-[1_1_16rem] rounded-lg bg-paper p-3">
                                      <p className="text-xs font-semibold text-ink/70">
                                        {t('corpusSimilarityExactInSource')}
                                      </p>
                                      <p
                                        dir="auto"
                                        className="mt-1 wrap-anywhere font-serif text-sm leading-relaxed text-ink/85"
                                      >
                                        {span.matchedSnippet}
                                      </p>
                                    </div>
                                  )}
                                </div>
                              </li>
                            ))}
                          </ul>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            )}

            {localStage === null && (
              <p className="text-sm text-ink/65">
                {t('corpusSimilarityLocalNotConfigured')}
              </p>
            )}
            {localStage?.error && (
              <p className="text-sm text-amber-800 dark:text-amber-200">
                {t('corpusSimilarityLocalError')}
              </p>
            )}
            {localStage != null && (
              <section
                data-testid="corpus-similarity-local-section"
                className="space-y-3"
              >
                <h3 className="text-sm font-semibold text-ink">
                  {t('corpusSimilarityLocalTitle')}
                </h3>
                {localStage.sources.length === 0 && !localStage.error && (
                  <p className="text-sm text-ink/65">
                    {t('corpusSimilarityLocalClear')}
                  </p>
                )}
                {localStage.sources.length > 0 && (
                  <ul className="space-y-4">
                    {localStage.sources.map((src) => {
                      const title =
                        locale === 'ar' && src.publication?.titleAr
                          ? src.publication.titleAr
                          : src.publication?.title;
                      return (
                        <li
                          key={src.articleId}
                          data-testid="corpus-similarity-source"
                          className="rounded-md border border-ink/10 bg-surface/80 p-3 dark:border-white/10"
                        >
                          <div className="flex flex-wrap items-baseline justify-between gap-2">
                            {src.publication?.slug ? (
                              <Link
                                href={`/publications/${src.publication.slug}`}
                                className="min-w-0 wrap-anywhere text-sm font-semibold text-accent hover:underline"
                              >
                                {title ?? src.publication.slug}
                              </Link>
                            ) : (
                              <span className="min-w-0 wrap-anywhere text-sm font-semibold text-ink">
                                {src.indexedOnly
                                  ? t('corpusSimilarityIndexedOnly')
                                  : src.articleId}
                              </span>
                            )}
                            <span
                              className={localSimilarityBadgeCls(
                                src.maxSimilarity,
                                localStage.threshold,
                              )}
                            >
                              {t('corpusSimilarityMax', {
                                percent: formatLocalPercent(src.maxSimilarity),
                              })}
                            </span>
                          </div>
                          <ul className="mt-2 space-y-2">
                            {src.snippets.map((sn, i) => (
                              <li key={i} className="text-xs text-ink/70">
                                <p dir="auto" className="wrap-anywhere">
                                  <span className="font-medium text-ink/50">
                                    {t('corpusSimilaritySubmissionBit')}:{' '}
                                  </span>
                                  {sn.submissionSnippet}
                                </p>
                                <p dir="auto" className="mt-1 wrap-anywhere">
                                  <span className="font-medium text-ink/50">
                                    {t('corpusSimilarityCorpusBit')}:{' '}
                                  </span>
                                  {sn.matchedSnippet}
                                </p>
                              </li>
                            ))}
                          </ul>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            )}

            {webStage === null && (
              <p
                data-testid="corpus-similarity-web-not-configured"
                className="text-sm text-ink/65"
              >
                {t('corpusSimilarityWebNotConfigured')}
              </p>
            )}
            {webStage?.error && (
              <p
                data-testid="corpus-similarity-web-error"
                className="text-sm text-amber-800 dark:text-amber-200"
              >
                {t('corpusSimilarityWebError')}
              </p>
            )}
            {webStage != null && (
              <section
                data-testid="corpus-similarity-web-section"
                className="space-y-3"
              >
                <h3 className="text-sm font-semibold text-ink">
                  {t('corpusSimilarityWebTitle')}
                </h3>
                <p className="text-xs leading-relaxed text-ink/60">
                  {t('corpusSimilarityWebDisclaimer')}
                </p>
                {webStage.sources.length === 0 && !webStage.error && (
                  <p className="text-sm text-ink/65">
                    {t('corpusSimilarityWebClear')}
                  </p>
                )}
                {webStage.sources.length > 0 && (
                  <ul className="space-y-4">
                    {webStage.sources.map((src) => (
                      <li
                        key={src.sourceUrl}
                        data-testid="corpus-similarity-source"
                        className="rounded-md border border-ink/10 bg-surface/80 p-3 dark:border-white/10"
                      >
                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                          <a
                            href={src.sourceUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="break-all text-sm font-semibold text-accent hover:underline"
                          >
                            {src.sourceUrl}
                          </a>
                          <span
                            className={webSimilarityBadgeCls(
                              src.maxSimilarity,
                              webStage.threshold,
                            )}
                          >
                            {t('corpusSimilarityMax', {
                              percent: formatWebPercent(src.maxSimilarity),
                            })}
                          </span>
                        </div>
                        <ul className="mt-2 space-y-2">
                          {src.snippets.map((sn, i) => (
                            <li key={i} className="text-xs text-ink/70">
                              <p dir="auto" className="wrap-anywhere">
                                <span className="font-medium text-ink/50">
                                  {t('corpusSimilaritySubmissionBit')}:{' '}
                                </span>
                                {sn.querySnippet}
                              </p>
                              <p dir="auto" className="mt-1 wrap-anywhere">
                                <span className="font-medium text-ink/50">
                                  {t('corpusSimilarityWebBit')}:{' '}
                                </span>
                                {sn.matchedSnippet}
                              </p>
                            </li>
                          ))}
                        </ul>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}

            <div className="pt-1">
              <Button
                type="button"
                variant="outline"
                data-testid="corpus-similarity-run-again"
                onClick={() => void runCheck()}
              >
                {t('corpusSimilarityRunAgain')}
              </Button>
            </div>
          </div>
        )}
      </CollapsibleSection>
    </section>
  );
}
