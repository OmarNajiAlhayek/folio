'use client';

import * as Tabs from '@radix-ui/react-tabs';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import { Progress } from '@/components/ui/progress';
import { CONSTRUCTOR_ENTRY_POINTS_ENABLED } from '@/lib/constructor-entry-points';

const roles = ['author', 'editor', 'reviewer', 'copyeditor'] as const;
type Role = (typeof roles)[number];
type Stat = { label: string; value: string };
const constructor = CONSTRUCTOR_ENTRY_POINTS_ENABLED;

function PreviewStats({ stats }: { stats: Stat[] }) {
  return (
    <dl className="mt-auto grid grid-cols-2 gap-3 border-t border-ink/15 pt-3">
      {stats.map((stat) => (
        <div key={stat.label} className="min-w-0">
          <dt className="text-xs font-medium text-ink/75">{stat.label}</dt>
          <dd className="mt-0.5 text-sm font-semibold text-ink">
            {stat.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function PreviewProgress({ label, value }: { label: string; value: number }) {
  const labelId = useId();
  const format = useFormatter();
  const locale = useLocale();
  const percentage = format.number(value / 100, {
    style: 'percent',
    numberingSystem: locale === 'ar' ? 'arab' : 'latn',
  });
  return (
    <div className="mt-3 mb-4">
      <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-x-3 text-xs font-medium text-ink/75">
        <span id={labelId}>{label}</span>
        <bdi>{percentage}</bdi>
      </div>
      <Progress
        value={value}
        aria-labelledby={labelId}
        aria-valuetext={percentage}
        className="motion-reduce:[&>div]:transition-none"
      />
    </div>
  );
}

export function RolePreview() {
  const t = useTranslations('Home.simulator');
  const format = useFormatter();
  const locale = useLocale();
  const dir = locale === 'ar' ? 'rtl' : 'ltr';
  const [activeRole, setActiveRole] = useState<string>('author');
  const number = (value: number) =>
    format.number(value, {
      numberingSystem: locale === 'ar' ? 'arab' : 'latn',
    });

  const cards = {
    author: {
      title: t('author.title'),
      status: t('author.status'),
      details: t(constructor ? 'author.details' : 'author.detailsUpload'),
      milestone: t(constructor ? 'author.milestone' : 'author.milestoneUpload'),
      progress: 20,
      stats: constructor
        ? [
            { label: t('author.statSections'), value: number(7) },
            { label: t('author.statWords'), value: number(3420) },
          ]
        : [
            { label: t('author.statFiles'), value: number(3) },
            { label: t('author.statReady'), value: t('readyValue') },
          ],
    },
    reviewer: {
      title: t('reviewer.title'),
      status: t('reviewer.status'),
      details: t('reviewer.details'),
      milestone: t('reviewer.milestone'),
      progress: 75,
      stats: [
        {
          label: t('reviewer.statTime'),
          value: t('reviewer.statTimeValue', { days: number(14) }),
        },
        { label: t('reviewer.statModel'), value: t('reviewer.statModelValue') },
      ],
    },
    copyeditor: {
      title: t('copyeditor.title'),
      status: t('copyeditor.status'),
      details: t('copyeditor.details'),
      milestone: t('copyeditor.milestone'),
      progress: 95,
      stats: [
        { label: t('copyeditor.statFiles'), value: number(3) },
        { label: t('copyeditor.statReady'), value: t('readyValue') },
      ],
    },
  } satisfies Record<
    Exclude<Role, 'editor'>,
    {
      title: string;
      status: string;
      details: string;
      milestone: string;
      progress: number;
      stats: Stat[];
    }
  >;

  return (
    <section
      aria-labelledby="role-preview-heading"
      className="min-w-0 rounded-2xl border border-ink/15 bg-surface p-4 sm:p-6"
    >
      <h2
        id="role-preview-heading"
        className="font-serif text-xl font-bold text-ink"
      >
        {t('heading')}
      </h2>
      <p className="mt-1 text-sm text-ink/75">{t('sample')}</p>

      <Tabs.Root
        value={activeRole}
        onValueChange={setActiveRole}
        dir={dir}
        className="mt-4"
      >
        <Tabs.List
          aria-labelledby="role-preview-heading"
          className="grid grid-cols-2 gap-1 rounded-xl bg-ink/5 p-1 sm:grid-cols-4"
        >
          {roles.map((role) => (
            <Tabs.Trigger
              key={role}
              value={role}
              className="min-h-11 min-w-0 rounded-lg border border-transparent px-1.5 py-2 text-sm font-semibold text-ink/80 hover:bg-ink/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent data-[state=active]:border-ink/15 data-[state=active]:bg-surface data-[state=active]:text-ink"
            >
              {t(`tabs.${role}`)}
            </Tabs.Trigger>
          ))}
        </Tabs.List>

        {/* The panels share a grid cell so the tallest panel reserves space. */}
        <div className="mt-3 grid">
          {roles.map((role) => {
            const inactive = activeRole !== role;
            const card = role === 'editor' ? null : cards[role];
            return (
              <Tabs.Content
                key={role}
                value={role}
                forceMount
                inert={inactive}
                aria-hidden={inactive || undefined}
                className="col-start-1 row-start-1 flex min-w-0 flex-col rounded-xl border border-ink/15 bg-surface-muted p-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent data-[state=inactive]:invisible"
              >
                {card ? (
                  <>
                    <p className="text-xs font-semibold text-[#963c29] dark:text-accent">
                      {card.status}
                    </p>
                    <h3 className="mt-1 font-serif text-lg leading-snug font-bold text-ink">
                      {card.title}
                    </h3>
                    <p className="mt-1.5 text-sm leading-relaxed text-ink/80">
                      {card.details}
                    </p>
                    <PreviewProgress
                      label={card.milestone}
                      value={card.progress}
                    />
                    <PreviewStats stats={card.stats} />
                  </>
                ) : (
                  <>
                    <p className="text-xs font-semibold text-[#963c29] dark:text-accent">
                      {t('editor.generalScope')}
                    </p>
                    <h3 className="mt-1 font-serif text-lg leading-snug font-bold text-ink">
                      {t('editor.generalTitle')}
                    </h3>
                    <p className="mt-1 text-sm leading-relaxed text-ink/80">
                      {t('editor.generalDetails')}
                    </p>
                    <div className="mt-3 border-s-2 border-accent/70 ps-3">
                      <h3 className="font-serif text-base font-bold text-ink">
                        {t('editor.journalTitle')}
                      </h3>
                      <p className="mt-0.5 text-xs font-semibold text-ink/75">
                        {t('editor.journalScope')}
                      </p>
                      <p className="mt-1 text-sm leading-relaxed text-ink/80">
                        {t('editor.journalDetails')}
                      </p>
                    </div>
                    <PreviewProgress label={t('editor.milestone')} value={50} />
                    <PreviewStats
                      stats={[
                        {
                          label: t('editor.journalCountLabel'),
                          value: number(9),
                        },
                        { label: t('editor.statReviewers'), value: number(5) },
                      ]}
                    />
                  </>
                )}
              </Tabs.Content>
            );
          })}
        </div>
      </Tabs.Root>
    </section>
  );
}
