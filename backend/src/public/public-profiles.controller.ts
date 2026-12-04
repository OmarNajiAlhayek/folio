import {
  Controller,
  Get,
  Header,
  NotFoundException,
  Param,
  Query,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { PublicationCatalogService } from '../submissions/publication-catalog.service';
import { UsersService } from '../users/users.service';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import type { RequestUser } from '../common/types/request-user';

function publicationPage(value?: string): number {
  const page = Number(value);
  return Number.isSafeInteger(page) && page > 0 && page <= 1_000_000 ? page : 1;
}

@ApiTags('public')
@Controller('public/profiles')
@Throttle({ public: {} })
export class PublicProfilesController {
  constructor(
    private readonly users: UsersService,
    private readonly publications: PublicationCatalogService,
  ) {}

  @Get(':slug')
  async getProfile(@Param('slug') slug: string, @Query('page') page?: string) {
    const record = await this.users.toPublicResearcherProfileBySlug(slug);
    if (!record) {
      throw new NotFoundException({
        message: 'Public profile not found',
        code: 'NOT_FOUND',
      });
    }

    const { userId, featuredPublicationIds, ...profile } = record;
    const { items, total, featured, hasMore } =
      await this.publications.findPublishedByAuthorId(
        userId,
        featuredPublicationIds,
        publicationPage(page),
        true,
      );
    return {
      ...profile,
      publications: items,
      featuredPublications: featured,
      totalPublications: total,
      hasMorePublications: hasMore,
    };
  }
}

@ApiTags('auth')
@Controller('auth/me/researcher-profile/publications')
@UseGuards(AuthGuard('jwt'))
export class MyResearcherPublicationsController {
  constructor(
    private readonly users: UsersService,
    private readonly publications: PublicationCatalogService,
  ) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  async list(@CurrentUser() user: RequestUser, @Query('page') page?: string) {
    const researcher = await this.users.findById(user.sub);
    if (!researcher) throw new NotFoundException();
    return this.publications.findPublishedByAuthorId(
      researcher.id,
      researcher.featuredPublicationIds,
      publicationPage(page),
    );
  }
}
