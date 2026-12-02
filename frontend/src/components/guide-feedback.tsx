'use client';

import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import type { GuideArticle } from '@/lib/user-guide';

export function GuideFeedback({ article }: { article: GuideArticle }) {
  const t = useTranslations('UserGuide');
  const locale = useLocale();
  const [status, setStatus] = useState<'idle' | 'sending' | 'sent' | 'error'>(
    'idle',
  );

  async function send(event: 'helpful' | 'unhelpful') {
    setStatus('sending');
    const params = new URLSearchParams({ locale, article, event });
    try {
      const response = await fetch(`/api/guide-feedback?${params}`, {
        method: 'POST',
      });
      setStatus(response.ok ? 'sent' : 'error');
    } catch {
      setStatus('error');
    }
  }

  return (
    <aside className="mt-8 border-t border-ink/15 pt-4">
      {status === 'sent' ? (
        <p role="status" className="text-sm text-ink/75">
          {t('feedbackThanks')}
        </p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <p className="me-1 text-sm font-medium text-ink">
              {t('feedbackQuestion')}
            </p>
            <Button
              size="sm"
              variant="outline"
              disabled={status === 'sending'}
              onClick={() => void send('helpful')}
            >
              {t('feedbackYes')}
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={status === 'sending'}
              onClick={() => void send('unhelpful')}
            >
              {t('feedbackNo')}
            </Button>
          </div>
          {status === 'error' && (
            <p role="status" className="mt-2 text-sm text-ink/75">
              {t('feedbackError')}
            </p>
          )}
        </>
      )}
    </aside>
  );
}
