import { DiscussionStage } from '../entities/discussion-stage.enum';
import { SubmissionReviewMethod } from '../entities/submission-review-method.enum';
import { SubmissionStatus } from '../entities/submission-status.enum';
import type { Submission } from '../entities/submission.entity';

export type DiscussionRole = 'editor' | 'author' | 'reviewer' | 'assistant';

export function discussionStages(
  submission: Pick<Submission, 'status' | 'productionStartedAt'>,
  hasReviews: boolean,
  hasCopyedit: boolean,
): DiscussionStage[] {
  const { status, productionStartedAt } = submission;
  if (status === SubmissionStatus.DRAFT) return [];
  const stages = [DiscussionStage.SUBMISSION];
  if (
    hasReviews ||
    status === SubmissionStatus.UNDER_REVIEW ||
    status === SubmissionStatus.REVISIONS_REQUESTED
  ) {
    stages.push(DiscussionStage.REVIEW);
  }
  if (hasCopyedit || status === SubmissionStatus.COPYEDITING) {
    stages.push(DiscussionStage.COPYEDITING);
  }
  if (productionStartedAt) stages.push(DiscussionStage.PRODUCTION);
  return stages;
}

export function isDiscussionAudienceAllowed(
  stage: DiscussionStage,
  methods: (SubmissionReviewMethod | null)[],
  roles: DiscussionRole[],
): boolean {
  if (
    stage !== DiscussionStage.REVIEW ||
    methods.every((method) => method === SubmissionReviewMethod.OPEN)
  ) {
    return true;
  }
  const reviewerCount = roles.filter((role) => role === 'reviewer').length;
  return (
    reviewerCount === 0 || (reviewerCount === 1 && !roles.includes('author'))
  );
}
