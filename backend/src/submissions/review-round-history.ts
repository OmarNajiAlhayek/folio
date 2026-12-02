import { ConflictException } from '@nestjs/common';
import type { SubmissionDecisionKind } from '@folio/shared/contracts/email-events';
import type { SubmissionReviewMethod } from '../entities/submission-review-method.enum';
import type { RevisionSeverity } from './submission-workflow.constants';

export type ReviewRoundHistory = {
  round: number;
  submittedAt?: string;
  authorResponse?: string | null;
  reviewMethod?: SubmissionReviewMethod;
  decision?: {
    kind: SubmissionDecisionKind;
    revisionSeverity: RevisionSeverity | null;
    message: string | null;
    recordedAt: string;
  };
};

export function assertExpectedReviewRound(
  expected: number | undefined,
  actual: number,
): void {
  if (expected !== undefined && expected !== actual) {
    throw new ConflictException({
      message: 'The current review round has changed. Reload and try again.',
      code: 'REVIEW_ROUND_CONFLICT',
    });
  }
}

export function updateReviewRoundHistory(
  history: ReviewRoundHistory[] | undefined,
  entry: ReviewRoundHistory,
): ReviewRoundHistory[] {
  const rows = history ?? [];
  return [
    ...rows.filter((row) => row.round !== entry.round),
    { ...rows.find((row) => row.round === entry.round), ...entry },
  ].sort((a, b) => a.round - b.round);
}
