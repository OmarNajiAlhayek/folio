import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsString, MaxLength, MinLength } from 'class-validator';

export class CreateRoleInvitationDto {
  @ApiProperty({ enum: ['editor', 'journal_manager', 'section_editor'] })
  @IsString()
  @IsIn(['editor', 'journal_manager', 'section_editor'])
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
