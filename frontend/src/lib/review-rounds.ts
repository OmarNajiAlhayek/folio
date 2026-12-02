import type {
  ReviewRoundDecision,
  ReviewRoundHistory,
  SubmissionRecord,
} from '@/lib/queries/submissions';

export function getReviewRoundHistory(submission: SubmissionRecord | null) {
  const history = new Map(
    submission?.reviewRoundHistory?.map((row) => [row.round, row]),
  );
  if (!submission) return history;
  const currentRound = submission.revisionRound ?? 0;
  const { lastDecisionKind } = submission;
  const update = (round: number, entry: Partial<ReviewRoundHistory>) => {
    history.set(round, { round, ...entry, ...history.get(round) });
  };
  if (lastDecisionKind) {
    const kind: ReviewRoundDecision['kind'] =
      lastDecisionKind === 'desk_reject' ||
      lastDecisionKind === 'post_review_reject'
        ? 'rejected'
        : lastDecisionKind;
    const round =
      kind === 'revisions_requested' ? currentRound - 1 : currentRound;
    if (round >= 0) {
      update(round, {
        decision: {
          kind,
          revisionSeverity: submission.revisionSeverity ?? null,
          message: submission.messageForAuthor ?? null,
        },
      });
    }
  }
  if (
    currentRound > 0 &&
    submission.status !== 'revisions_requested' &&
    submission.authorResponseToReviewers?.trim()
  ) {
    update(currentRound, {
      authorResponse: submission.authorResponseToReviewers,
    });
  }
  return history;
}

export function parseReviewRound(value: string | null) {
  if (!value || !/^[1-9][0-9]*$/.test(value)) return null;
  const round = Number(value);
  return Number.isSafeInteger(round) ? round - 1 : null;
}
