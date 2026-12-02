import { useTranslations } from 'next-intl';
import { CircleHelp } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import type { GuideArticle } from '@/lib/user-guide';

export function GuideLink({
  article,
  openInNewTab = false,
}: {
  article: GuideArticle;
  openInNewTab?: boolean;
}) {
  const t = useTranslations('UserGuide');
  return (
    <Link
      href={`/guide/${article}`}
      target={openInNewTab ? '_blank' : undefined}
      rel={openInNewTab ? 'noopener noreferrer' : undefined}
      className="inline-flex min-h-10 items-center gap-2 text-sm font-medium text-accent underline-offset-4 hover:underline"
    >
      <CircleHelp className="size-4 shrink-0" aria-hidden />
      {t(`articles.${article}.title`)}
      {openInNewTab && <span className="sr-only">{t('opensInNewTab')}</span>}
    </Link>
  );
}
