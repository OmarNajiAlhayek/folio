import Image from 'next/image';
import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { GuideFeedback } from '@/components/guide-feedback';
import { guideScreenshots, isGuideArticle } from '@/lib/user-guide';
import { PAGE_SHELL } from '@/lib/page-shell';

type Props = { params: Promise<{ article: string }> };

export async function generateMetadata({ params }: Props) {
  const { article } = await params;
  if (!isGuideArticle(article)) notFound();
  const t = await getTranslations('UserGuide');
  return {
    title: t(`articles.${article}.title`),
    description: t(`articles.${article}.summary`),
  };
}

export default async function GuideArticlePage({ params }: Props) {
  const { article } = await params;
  if (!isGuideArticle(article)) notFound();
  const t = await getTranslations('UserGuide');
  const locale = await getLocale();
  const base = `articles.${article}` as const;
  const steps = t.raw(`${base}.steps`) as string[];
  const screenshots = guideScreenshots[article] ?? [];
  const isReference = [
    'statuses',
    'troubleshooting',
    'permissions',
    'anonymity',
  ].includes(article);
  const StepList = isReference ? 'ul' : 'ol';
  return (
    <main className={PAGE_SHELL}>
      <article className="mx-auto max-w-3xl">
        <Link
          href="/guide"
          className="inline-block py-2 text-sm font-medium text-accent underline underline-offset-4"
        >
          {t('back')}
        </Link>
        <header className="mt-4 border-s-4 border-accent/70 ps-5">
          <h1 className="font-serif text-3xl font-semibold text-ink sm:text-4xl">
            {t(`${base}.title`)}
          </h1>
          <p className="mt-2 text-ink/75">{t(`${base}.summary`)}</p>
        </header>
        <div className="mt-7 space-y-6 rounded-2xl border border-ink/10 bg-surface p-5 sm:p-8">
          <section>
            <h2 className="font-semibold text-ink">{t('before')}</h2>
            <p className="mt-1 leading-relaxed text-ink/75">
              {t(`${base}.before`)}
            </p>
          </section>
          <section>
            <h2 className="font-semibold text-ink">
              {t(isReference ? 'reference' : 'steps')}
            </h2>
            <StepList
              className={`mt-2 ${isReference ? 'list-disc' : 'list-decimal'} space-y-2 ps-6 leading-relaxed text-ink/85 marker:font-semibold marker:text-accent`}
            >
              {steps.map((step) => (
                <li key={step} className="ps-1">
                  {step}
                </li>
              ))}
            </StepList>
          </section>
          <section>
            <h2 className="font-semibold text-ink">{t('result')}</h2>
            <p className="mt-1 leading-relaxed text-ink/75">
              {t(`${base}.result`)}
            </p>
          </section>
        </div>
        {screenshots.length > 0 && (
          <section
            className="mt-8 space-y-5"
            aria-labelledby="guide-screenshots"
          >
            <h2
              id="guide-screenshots"
              className="font-serif text-2xl font-semibold text-ink"
            >
              {t('screenshots')}
            </h2>
            {screenshots.map(({ name, width, height, heightAr }) => {
              const src = `/guide-screenshots/${locale}/${name}.webp`;
              return (
                <figure
                  key={name}
                  className="w-full"
                  style={{ maxWidth: width }}
                >
                  <a
                    href={src}
                    className="block rounded-xl focus-visible:outline-2 focus-visible:outline-accent"
                  >
                    <Image
                      src={src}
                      width={width}
                      height={locale === 'ar' ? (heightAr ?? height) : height}
                      alt={t(`images.${name}`)}
                      className="h-auto w-full rounded-xl border border-ink/15"
                      unoptimized
                    />
                  </a>
                  <figcaption className="mt-2 text-sm text-ink/70">
                    {t(`images.${name}`)} {t('enlarge')}
                  </figcaption>
                </figure>
              );
            })}
          </section>
        )}
        {article === 'start-submission' && (
          <Link
            href="/dashboard?authorOnboarding=1"
            className="mt-6 inline-block font-medium text-accent underline underline-offset-4"
          >
            {t('reopen')}
          </Link>
        )}
        {article === 'track-manuscript' && (
          <Link
            href="/guide/statuses"
            className="mt-6 inline-block font-medium text-accent underline underline-offset-4"
          >
            {t('articles.statuses.title')}
          </Link>
        )}
        <GuideFeedback article={article} />
      </article>
    </main>
  );
}
