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
  @IsString()
  @MaxLength(MAX_LEN)
  subjectTemplate: string;

  @IsString()
  @MaxLength(MAX_LEN)
  htmlBody: string;

  @IsString()
  @MaxLength(MAX_LEN)
  textBody: string;
}

export class PatchEmailTemplateDto extends TemplateDraftDto {
  @IsISO8601()
  expectedUpdatedAt: string;
}

export class PreviewEmailTemplateDto {
  @IsOptional()
  @IsBoolean()
  isOverdue?: boolean;

  @ValidateIf((_, draft) => draft !== undefined)
  @IsObject()
  @ValidateNested()
  @Type(() => TemplateDraftDto)
  draft?: TemplateDraftDto;
}
