import { useLocale, useTranslations } from 'next-intl';
import { ExternalLink, ShieldCheck, UserRound } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { parseKeywordsFromStorage } from '@/lib/keywords';
import type { PublicResearcherProfile } from '@/lib/profile-types';
import type { PublicationListItem } from '@/lib/publication-types';

export function researcherPublicationTitle(
  item: PublicationListItem,
  locale: string,
) {
  return (locale === 'ar' && item.titleAr?.trim()) || item.title;
}

function TopicList({ raw }: { raw: string | null }) {
  const topics = [
    ...new Set(parseKeywordsFromStorage(raw?.replace(/[،؛]/g, ','))),
  ];
  if (!topics.length) return null;
  return (
    <ul className="mt-2 flex flex-wrap gap-2">
      {topics.map((topic) => (
        <li
          key={topic}
          className="break-words rounded-full bg-ink/5 px-3 py-1 text-sm text-ink/75"
        >
          {topic}
        </li>
      ))}
    </ul>
  );
}

function PublicationCards({ items }: { items: PublicationListItem[] }) {
  const locale = useLocale();
  const yearFormat = new Intl.DateTimeFormat(locale, {
    year: 'numeric',
    timeZone: 'UTC',
  });
  return (
    <ul className="divide-y divide-ink/10 overflow-hidden rounded-xl border border-ink/10 bg-surface">
      {items.map((item) => {
        const title = researcherPublicationTitle(item, locale);
        const journal =
          locale === 'ar' ? item.journal?.titleAr : item.journal?.titleEn;
        const year = item.publishedAt
          ? yearFormat.format(new Date(item.publishedAt))
          : null;
        return (
          <li key={item.id} className="p-4 sm:p-5">
            <h3 className="font-semibold text-ink">
              {item.slug ? (
                <Link
                  href={`/publications/${encodeURIComponent(item.slug)}`}
                  className="hover:text-accent hover:underline"
                >
                  {title}
                </Link>
              ) : (
                title
              )}
            </h3>
            {(journal || year) && (
              <p className="mt-1 text-sm text-ink/65">
                {[journal, year].filter(Boolean).join(' · ')}
              </p>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function ResearcherProfileView({
  profile,
  page = 1,
  preview = false,
}: {
  profile: PublicResearcherProfile;
  page?: number;
  preview?: boolean;
}) {
  const t = useTranslations('PublicResearcherProfile');
  const locale = useLocale();
  const count = new Intl.NumberFormat(locale).format(profile.totalPublications);
  const href = `/profiles/${encodeURIComponent(profile.slug)}`;
  const NameHeading = preview ? 'h2' : 'h1';

  return (
    <div className="space-y-8">
      <header className="rounded-2xl border border-ink/10 bg-surface p-6 shadow-sm sm:p-8">
        <div className="flex items-start gap-4">
          <div className="flex size-12 shrink-0 items-center justify-center rounded-full bg-accent/10 text-accent sm:size-14">
            <UserRound className="size-7" aria-hidden />
          </div>
          <div className="min-w-0">
            <NameHeading className="break-words font-serif text-3xl font-bold text-ink">
              {profile.displayName}
            </NameHeading>
            {profile.affiliation?.trim() && (
              <p className="mt-1 break-words text-sm text-ink/70">
                {profile.affiliation}
              </p>
            )}
            {profile.orcid && (
              <a
                href={`https://orcid.org/${profile.orcid}`}
                target="_blank"
                rel="noreferrer"
                className="mt-2 inline-flex flex-wrap items-center gap-1.5 text-sm font-medium text-accent hover:underline"
              >
                {t('orcid')} <bdi dir="ltr">{profile.orcid}</bdi>
                <ExternalLink className="size-3.5" aria-hidden />
              </a>
            )}
          </div>
        </div>
        {profile.bio?.trim() && (
          <p className="mt-6 whitespace-pre-wrap break-words text-sm leading-relaxed text-ink/85">
            {profile.bio}
          </p>
        )}
        {profile.reviewKeywords?.trim() && (
          <div className="mt-6">
            <h2 className="text-sm font-semibold text-ink">
              {t('researchInterests')}
            </h2>
            <TopicList raw={profile.reviewKeywords} />
          </div>
        )}
      </header>

      {profile.totalPublications > 0 && (
        <section className="space-y-4">
          <h2 className="font-serif text-xl font-bold text-ink">
            {t('publicationCount', { count })}
          </h2>
          {profile.featuredPublications.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-sm font-semibold text-accent">
                {t('featuredPublications')}
              </h3>
              <PublicationCards items={profile.featuredPublications} />
            </div>
          )}
          {profile.publications.length > 0 && (
            <div className="space-y-2">
              {profile.featuredPublications.length > 0 && (
                <h3 className="text-sm font-semibold text-ink/75">
                  {t('morePublications')}
                </h3>
              )}
              <PublicationCards items={profile.publications} />
            </div>
          )}
          {!preview && (page > 1 || profile.hasMorePublications) && (
            <nav
              aria-label={t('publications')}
              className="flex items-center justify-between gap-4 text-sm font-semibold text-accent"
            >
              {page > 1 && (
                <Link
                  href={page === 2 ? href : `${href}?page=${page - 1}`}
                  className="hover:underline"
                >
                  {t('previousPage')}
                </Link>
              )}
              {profile.hasMorePublications && (
                <Link
                  href={`${href}?page=${page + 1}`}
                  className="ms-auto hover:underline"
                >
                  {t('nextPage')}
                </Link>
              )}
            </nav>
          )}
        </section>
      )}

      {profile.reviewer && (
        <section className="rounded-xl border border-ink/10 bg-surface p-5">
          <h2 className="font-serif text-xl font-bold text-ink">
            {t('reviewContribution')}
          </h2>
          <p className="mt-2 flex items-center gap-2 text-sm font-semibold text-accent">
            <ShieldCheck className="size-4 shrink-0" aria-hidden />{' '}
            {t('verifiedReviewer')}
          </p>
          {profile.reviewer.areas && <TopicList raw={profile.reviewer.areas} />}
        </section>
      )}

      {profile.totalPublications === 0 && (
        <p className="rounded-xl border border-dashed border-ink/15 p-4 text-sm text-ink/65">
          {t('noPublications')}
        </p>
      )}
    </div>
  );
}
