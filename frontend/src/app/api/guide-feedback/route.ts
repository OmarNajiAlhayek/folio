import { hasLocale } from 'next-intl';
import { routing } from '@/i18n/routing';
import { isGuideArticle } from '@/lib/user-guide';

export function POST(request: Request) {
  const { searchParams } = new URL(request.url);
  const locale = searchParams.get('locale');
  const article = searchParams.get('article');
  const event = searchParams.get('event');
  if (!hasLocale(routing.locales, locale))
    return new Response(null, { status: 400 });

  if (event === 'search-no-results') {
    console.info(JSON.stringify({ feature: 'user-guide', event, locale }));
  } else if (
    (event === 'helpful' || event === 'unhelpful') &&
    article &&
    isGuideArticle(article)
  ) {
    console.info(
      JSON.stringify({ feature: 'user-guide', event, locale, article }),
    );
  } else {
    return new Response(null, { status: 400 });
  }
  return new Response(null, { status: 204 });
}
