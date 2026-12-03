'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { apiJson } from '@/lib/api';
import { startOrcidAuth, type OrcidAuthMode } from '@/lib/orcid-auth';
import { queryKeys } from '@/lib/query-keys';
import { cn } from '@/lib/utils';

type OrcidButtonProps = {
  mode?: OrcidAuthMode;
  next?: string;
  divider?: 'before' | 'after';
  className?: string;
};

function OrcidIcon() {
  // ORCID brand mark — must stay inline SVG (official colors + “iD” glyph; not in Lucide).
  return (
    <svg className="size-5 shrink-0" viewBox="0 0 256 256" aria-hidden>
      <circle cx="128" cy="128" r="118" fill="#A6CE39" />
      <text
        x="128"
        y="148"
        textAnchor="middle"
        fill="#fff"
        fontSize="72"
        fontWeight="700"
        fontFamily="system-ui, sans-serif"
      >
        iD
      </text>
    </svg>
  );
}

export function OrcidButton({
  mode = 'login',
  next,
  divider,
  className,
}: OrcidButtonProps) {
  const t = useTranslations('Orcid');
  const locale = useLocale();
  const { data, isPending } = useQuery({
    queryKey: queryKeys.orcidStatus,
    queryFn: ({ signal }) =>
      apiJson<{ enabled: boolean }>('/auth/orcid/status', { signal }),
    staleTime: 60_000,
    retry: false,
  });
  const enabled = data?.enabled === true;
  const label = mode === 'link' ? t('linkWithOrcid') : t('continueWithOrcid');
  const status = isPending
    ? t('checkingAvailability')
    : data?.enabled === false
      ? t('comingLater')
      : t('currentlyUnavailable');

  return (
    <>
      {enabled && divider === 'before' && <OrcidDivider />}
      <Button
        type="button"
        variant="outline"
        className={cn(
          'gap-2 disabled:cursor-not-allowed disabled:text-ink/70 disabled:opacity-100 disabled:hover:bg-paper',
          className,
        )}
        disabled={!enabled}
        onClick={() => startOrcidAuth({ mode, locale, next })}
      >
        <OrcidIcon />
        <span>
          {label}
          {!enabled && <span className="font-normal"> · {status}</span>}
        </span>
      </Button>
      {enabled && divider === 'after' && <OrcidDivider />}
    </>
  );
}

function OrcidDivider() {
  const t = useTranslations('Orcid');
  return (
    <div className="relative my-1 flex items-center gap-3">
      <div className="h-px flex-1 bg-ink/10 dark:bg-white/10" aria-hidden />
      <span className="text-xs font-medium uppercase tracking-wider text-ink/45">
        {t('or')}
      </span>
      <div className="h-px flex-1 bg-ink/10 dark:bg-white/10" aria-hidden />
    </div>
  );
}
