import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsString, MaxLength, MinLength } from 'class-validator';

export const JOURNAL_INVITATION_ROLES = [
  'editor',
  'journal_manager',
  'section_editor',
  'reviewer',
  'copyeditor',
] as const;

export class CreateRoleInvitationDto {
  @ApiProperty({ enum: [...JOURNAL_INVITATION_ROLES] })
  @IsString()
  @IsIn([...JOURNAL_INVITATION_ROLES])
  roleSlug: string;

  @ApiProperty({
    description: 'Target journal slug for the invited appointment',
    example: 'econj',
  })
  @IsString()
  @MinLength(1)
  @MaxLength(40)
  journalSlug: string;
}
