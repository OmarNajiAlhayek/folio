import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { ResearcherProfileView } from '@/components/researcher-profile-view';
import { PAGE_SHELL_NARROW } from '@/lib/page-shell';
import { serverPublicJson } from '@/lib/server-api';
import type { PublicResearcherProfile } from '@/lib/profile-types';

type Props = {
  params: Promise<{ locale: string; slug: string }>;
  searchParams: Promise<{ page?: string | string[] }>;
};

async function loadProfile(
  slug: string,
  page = 1,
): Promise<PublicResearcherProfile | null> {
  // Next can pass an encoded slug to metadata and a decoded slug to the page.
  let encodedSlug: string;
  try {
    encodedSlug = encodeURIComponent(decodeURIComponent(slug));
  } catch {
    return null;
  }
  return serverPublicJson<PublicResearcherProfile>(
    `/public/profiles/${encodedSlug}${page > 1 ? `?page=${page}` : ''}`,
  );
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug, locale } = await params;
  const [profile, t] = await Promise.all([
    loadProfile(slug),
    getTranslations({ locale, namespace: 'PublicResearcherProfile' }),
  ]);
  if (!profile) return {};

  return {
    title: profile.displayName,
    description: (profile.bio ?? profile.affiliation ?? t('title')).slice(
      0,
      300,
    ),
    robots: { index: true, follow: true },
  };
}

export default async function PublicResearcherProfilePage({
  params,
  searchParams,
}: Props) {
  const [{ locale, slug }, query] = await Promise.all([params, searchParams]);
  setRequestLocale(locale);

  const requestedPage = typeof query.page === 'string' ? Number(query.page) : 1;
  const page =
    Number.isSafeInteger(requestedPage) &&
    requestedPage > 0 &&
    requestedPage <= 1_000_000
      ? requestedPage
      : 1;
  const profile = await loadProfile(slug, page);
  if (!profile || (page > 1 && !profile.publications.length)) notFound();

  return (
    <main className={PAGE_SHELL_NARROW}>
      <ResearcherProfileView profile={profile} page={page} />
    </main>
  );
}
