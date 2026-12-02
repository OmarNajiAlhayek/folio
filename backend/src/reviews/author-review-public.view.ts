/** Redacted review row returned to the submission author (no confidential text, no recommendation). */
export type AuthorReviewPublicView = {
  id: string;
  round: number;
  commentsForAuthor: string;
  submittedAt: Date;
};
