import { MAX_REVIEW_DUE_DAYS, MIN_REVIEW_DUE_DAYS } from '@folio/shared';
import { ApiProperty } from '@nestjs/swagger';
import { IsInt, IsISO8601, Max, Min } from 'class-validator';

export class PatchReminderPolicyDto {
  @ApiProperty({ minimum: MIN_REVIEW_DUE_DAYS, example: 21 })
  @IsInt()
  @Min(MIN_REVIEW_DUE_DAYS)
  @Max(MAX_REVIEW_DUE_DAYS)
  reviewDueInDays: number;

  @ApiProperty({
    description:
      'Expected updated_at from GET (optimistic locking). Must match current row.',
  })
  @IsISO8601()
  expectedUpdatedAt: string;
}
