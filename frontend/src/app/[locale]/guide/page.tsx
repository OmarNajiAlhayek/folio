import { getTranslations } from 'next-intl/server';
import { normalizeText } from '@folio/shared/text/search-normalize';
import { GuideIndex } from '@/components/guide-index';
import { guideArticles, type GuideArticle } from '@/lib/user-guide';

export async function generateMetadata() {
  const t = await getTranslations('UserGuide');
  return { title: t('title'), description: t('intro') };
}

export default async function GuidePage() {
  const translators = await Promise.all(
    ['en', 'ar'].map((locale) =>
      getTranslations({ locale, namespace: 'UserGuide' }),
    ),
  );
  const searchIndex = {} as Record<GuideArticle, string>;
  for (const article of guideArticles) {
    const base = `articles.${article}` as const;
    searchIndex[article] = normalizeText(
      translators
        .flatMap((t) => [
          t(`${base}.title`),
          t(`${base}.summary`),
          t(`${base}.keywords`),
          t(`${base}.before`),
          ...(t.raw(`${base}.steps`) as string[]),
        ])
        .join(' '),
    );
  }
  return <GuideIndex searchIndex={searchIndex} />;
}
