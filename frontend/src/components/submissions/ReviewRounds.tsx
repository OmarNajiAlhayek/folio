import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';

export type ReviewRoundNavigationItem = {
  round: number;
  status: string;
};

export function ReviewRounds({
  rounds,
  selected,
  activeRound,
  onSelect,
  children,
}: {
  rounds: ReviewRoundNavigationItem[];
  selected: number;
  activeRound: number;
  onSelect: (round: number) => void;
  children: ReactNode;
}) {
  const t = useTranslations('ReviewRounds');
  const status = rounds.find((round) => round.round === selected)?.status;
  const canReturn =
    selected !== activeRound &&
    rounds.some(({ round }) => round === activeRound);

  return (
    <section
      id="review-rounds"
      aria-labelledby="review-rounds-heading"
      className="scroll-mt-24 rounded-2xl border border-ink/15 bg-surface shadow-xs"
    >
      <header className="border-b border-ink/10 px-4 py-4 sm:px-6">
        <h2
          id="review-rounds-heading"
          className="font-serif text-xl font-semibold text-ink"
        >
          {t('title')}
        </h2>
      </header>
      <div className="min-w-0 md:grid md:grid-cols-[10.5rem_minmax(0,1fr)]">
        <div className="border-b border-ink/10 bg-paper/50 p-4 md:border-b-0 md:border-e">
          <label className="grid gap-1 text-sm font-medium md:hidden">
            {t('select')}
            <select
              value={selected}
              onChange={(event) => onSelect(Number(event.target.value))}
              className="w-full rounded-lg border border-ink/20 bg-surface px-3 py-2 text-sm text-ink"
            >
              {rounds.map(({ round, status }) => (
                <option key={round} value={round}>
                  {t('option', { round: round + 1, status })}
                </option>
              ))}
            </select>
          </label>
          <nav aria-label={t('select')} className="hidden space-y-2 md:block">
            {rounds.map(({ round, status }) => (
              <button
                type="button"
                key={round}
                onClick={() => onSelect(round)}
                aria-current={round === selected ? 'true' : undefined}
                className="block w-full rounded-lg border border-transparent px-3 py-2.5 text-start text-sm text-ink hover:bg-ink/5 focus-visible:outline-2 focus-visible:outline-accent aria-[current=true]:border-accent/40 aria-[current=true]:bg-accent/10 aria-[current=true]:font-semibold"
              >
                <span className="block">
                  {t('round', { round: round + 1 })}
                </span>
                <span className="mt-0.5 block text-xs font-normal text-ink/75">
                  {status}
                </span>
              </button>
            ))}
          </nav>
        </div>
        <div className="min-w-0 space-y-5 p-4 sm:p-5">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-ink/10 pb-4">
            <div aria-live="polite">
              <h3 className="font-serif text-lg font-semibold text-ink">
                {t('round', { round: selected + 1 })}
              </h3>
              <p className="mt-1 text-sm text-ink/75">{status}</p>
            </div>
            {canReturn && (
              <button
                type="button"
                onClick={() => onSelect(activeRound)}
                className="text-sm font-medium text-accent underline underline-offset-4"
              >
                {t('returnToLatest')}
              </button>
            )}
          </div>
          {children}
        </div>
      </div>
    </section>
  );
}
