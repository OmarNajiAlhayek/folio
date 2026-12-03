import { MAX_REVIEW_DUE_DAYS, MIN_REVIEW_DUE_DAYS } from '@folio/shared';
import { IsInt, IsISO8601, Max, Min } from 'class-validator';

export class PatchReminderPolicyDto {
  @IsInt()
  @Min(MIN_REVIEW_DUE_DAYS)
  @Max(MAX_REVIEW_DUE_DAYS)
  reviewDueInDays: number;

  @IsISO8601()
  expectedUpdatedAt: string;
}
