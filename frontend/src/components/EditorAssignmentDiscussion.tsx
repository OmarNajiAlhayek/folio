'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { DiscussionPanel } from '@/components/WorkflowDiscussions';

export function EditorAssignmentDiscussion({
  assignmentSlug,
  round,
  allowCreate,
}: {
  assignmentSlug: string;
  round: number;
  allowCreate: boolean;
}) {
  const t = useTranslations('SubmissionDetail');
  const [expanded, setExpanded] = useState(false);

  return (
    <div className="space-y-3 border-t border-ink/10 pt-3">
      <button
        type="button"
        className="text-sm font-semibold text-accent hover:underline"
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
      >
        {t(expanded ? 'discussionToggleHide' : 'discussionToggleShow')}
      </button>
      {expanded && (
        <DiscussionPanel
          base={`/assignments/${encodeURIComponent(assignmentSlug)}/discussions`}
          stage="review"
          round={round}
          allowCreate={allowCreate}
          followLinks={false}
        />
      )}
    </div>
  );
}
