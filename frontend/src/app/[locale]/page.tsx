'use client';

import { ArrowRight, BadgeCheck, CloudUpload, Globe } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { Link } from '@/i18n/navigation';
import { PAGE_SHELL } from '@/lib/page-shell';
import { useMe } from '@/lib/queries/auth';
import { PublicationWorkflow } from './_components/publication-workflow';
import { RecentPublications } from './_components/recent-publications';
import { RolePreview } from './_components/role-preview';

const features = [
  { title: 'featureSubmitTitle', body: 'featureSubmitBody', Icon: CloudUpload },
  { title: 'featureReviewTitle', body: 'featureReviewBody', Icon: BadgeCheck },
  { title: 'featurePublicTitle', body: 'featurePublicBody', Icon: Globe },
] as const;

export default function HomePage() {
  const t = useTranslations('Home');
  const { data: viewer, isPending } = useMe();
  const showAuthLinks = !isPending && !viewer;

  return (
    <main className={PAGE_SHELL}>
      <div className="grid gap-8 pt-3 sm:pt-6 lg:grid-cols-[minmax(0,6fr)_minmax(0,5fr)] lg:items-center lg:gap-12">
        <header className="min-w-0">
          <h1 className="max-w-2xl font-serif text-[clamp(2rem,7vw,4rem)] leading-[1.1] font-extrabold text-balance text-ink ltr:tracking-tight">
            {t('title')}
          </h1>
          <p className="mt-4 max-w-xl text-pretty leading-relaxed text-ink/80 sm:text-lg">
            {t('intro')}
          </p>
          <div className="mt-6 flex flex-wrap items-center gap-3">
            <Button
              asChild
              variant="primary"
              className="min-h-11 gap-2 bg-[#963c29] shadow-none focus-visible:ring-accent dark:bg-accent dark:text-paper"
            >
              <Link href="/publications">
                {t('browsePublications')}
                <ArrowRight
                  size={17}
                  aria-hidden="true"
                  className="shrink-0 rtl:rotate-180"
                />
              </Link>
            </Button>
            {showAuthLinks && (
              <>
                <Button
                  asChild
                  variant="outline"
                  className="min-h-11 border-ink/35 bg-surface shadow-none focus-visible:ring-accent"
                >
                  <Link href="/register">{t('createAccount')}</Link>
                </Button>
                <Link
                  href="/login"
                  className="inline-flex min-h-11 items-center rounded-sm px-2 text-sm font-semibold text-ink underline underline-offset-4 hover:text-[#963c29] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent dark:hover:text-accent"
                >
                  {t('logIn')}
                </Link>
              </>
            )}
          </div>
        </header>
        <RolePreview />
      </div>

      <RecentPublications />
      <PublicationWorkflow />

      <section
        aria-label={t('featuresLabel')}
        className="mt-8 grid gap-3 sm:mt-10 sm:grid-cols-3"
      >
        {features.map(({ title, body, Icon }) => (
          <div
            key={title}
            className="rounded-xl border border-ink/15 bg-surface p-4 sm:p-5"
          >
            <div className="flex items-center gap-3">
              <Icon
                className="size-5 shrink-0 text-[#963c29] dark:text-accent"
                aria-hidden="true"
              />
              <h2 className="font-serif text-lg leading-tight font-bold text-ink">
                {t(title)}
              </h2>
            </div>
            <p className="mt-2 text-sm leading-relaxed text-ink/75">
              {t(body)}
            </p>
          </div>
        ))}
      </section>
    </main>
  );
}
