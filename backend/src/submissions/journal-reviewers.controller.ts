import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Query,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Permissions } from '../common/decorators/permissions.decorator';
import { PermissionsGuard } from '../common/guards/permissions.guard';
import type { RequestUser } from '../common/types/request-user';
import { PERMISSION_SLUGS } from '../rbac/permission-slugs';
import { JournalReviewersService } from './journal-reviewers.service';

class ReviewerHistoryPageQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(Number.MAX_SAFE_INTEGER / 25)
  page?: number;
}

class JournalReviewersQueryDto extends ReviewerHistoryPageQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(120)
  q?: string;
}

@ApiTags('journals')
@Controller('journals')
@UseGuards(AuthGuard('jwt'), PermissionsGuard)
@Permissions(PERMISSION_SLUGS.SUBMISSION_VIEW_EDITOR_QUEUE)
@ApiBearerAuth('JWT')
export class JournalReviewersController {
  constructor(private readonly reviewers: JournalReviewersService) {}

  @Get('reviewer-history/options')
  listJournals(@CurrentUser() user: RequestUser) {
    return this.reviewers.listJournals(user);
  }

  @Get(':slug/reviewers')
  listReviewers(
    @Param('slug') slug: string,
    @CurrentUser() user: RequestUser,
    @Query() query: JournalReviewersQueryDto,
  ) {
    return this.reviewers.listReviewers(slug, user, query.page, query.q);
  }

  @Get(':slug/reviewers/:reviewerId')
  getReviewer(
    @Param('slug') slug: string,
    @Param('reviewerId', ParseUUIDPipe) reviewerId: string,
    @CurrentUser() user: RequestUser,
    @Query() query: ReviewerHistoryPageQueryDto,
  ) {
    return this.reviewers.getReviewer(slug, reviewerId, user, query.page);
  }
}
