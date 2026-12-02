import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

import {
  ArrayMaxSize,
  IsArray,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
} from 'class-validator';

import { SubmissionStatus } from '../../entities/submission-status.enum';
import {
  REVISION_SEVERITIES,
  type RevisionSeverity,
} from '../submission-workflow.constants';

export class UpdateStatusDto {
  @ApiProperty({ enum: SubmissionStatus })
  @IsEnum(SubmissionStatus)
  status: SubmissionStatus;

  @ApiPropertyOptional({ enum: SubmissionStatus })
  @IsOptional()
  @IsEnum(SubmissionStatus)
  expectedStatus?: SubmissionStatus;

  @ApiPropertyOptional({ minimum: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  expectedRound?: number;

  @ApiPropertyOptional({
    description:
      'Optional message to the author when setting accepted, rejected, or revisions_requested',

    maxLength: 4000,
  })
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  messageForAuthor?: string;

  @ApiPropertyOptional({
    description:
      'Severity of the revision request. Required when setting revisions_requested, rejected otherwise.',
    enum: REVISION_SEVERITIES,
  })
  @IsOptional()
  @IsIn(REVISION_SEVERITIES)
  revisionSeverity?: RevisionSeverity;

  @ApiPropertyOptional({
    description:
      'Ids of reviewer-uploaded review_response files to release to the author with this decision.',
    type: [String],
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsUUID('all', { each: true })
  releaseReviewFileIds?: string[];

  @ApiPropertyOptional({
    description:
      'Reviews whose author-facing comments to share with this decision.',
    type: [String],
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsUUID('all', { each: true })
  releaseReviewIds?: string[];
}
