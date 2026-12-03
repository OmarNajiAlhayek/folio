import { redirect } from '@/i18n/navigation';
import type { Locale } from 'next-intl';

export default async function LegacySearchPage({
  params,
}: {
  params: Promise<{ locale: Locale }>;
}) {
  const { locale } = await params;
  redirect({ href: '/journal-manager/search-curation', locale });
}
