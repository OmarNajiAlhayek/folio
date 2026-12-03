import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsISO8601,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

const MAX_LEN = 200_000;

class TemplateDraftDto {
  @ApiProperty({ example: 'Review invitation: {{submissionTitle}}' })
  @IsString()
  @MaxLength(MAX_LEN)
  subjectTemplate: string;

  @ApiProperty()
  @IsString()
  @MaxLength(MAX_LEN)
  htmlBody: string;

  @ApiProperty()
  @IsString()
  @MaxLength(MAX_LEN)
  textBody: string;
}

export class PatchEmailTemplateDto extends TemplateDraftDto {
  @ApiProperty({
    description:
      'Expected updated_at from GET (optimistic locking). Must match current row.',
  })
  @IsISO8601()
  expectedUpdatedAt: string;
}

export class PreviewEmailTemplateDto {
  @ApiPropertyOptional({
    description:
      'For reminder-due only: toggle overdue branch in preview context.',
  })
  @IsOptional()
  @IsBoolean()
  isOverdue?: boolean;

  @ApiPropertyOptional({ type: TemplateDraftDto })
  @ValidateIf((_, draft) => draft !== undefined)
  @IsObject()
  @ValidateNested()
  @Type(() => TemplateDraftDto)
  draft?: TemplateDraftDto;
}
