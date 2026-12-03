import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Logger,
  Param,
  Post,
  Put,
  Query,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { AuthGuard } from '@nestjs/passport';
import { Permissions } from '../common/decorators/permissions.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { PermissionsGuard } from '../common/guards/permissions.guard';
import type { RequestUser } from '../common/types/request-user';
import { PERMISSION_SLUGS } from '../rbac/permission-slugs';
import { SearchCurationAccessService } from './search-curation-access.service';
import { SearchService } from './search.service';
import { SearchSyncService } from './search-sync.service';
import {
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  IsDefined,
  Min,
  ValidateNested,
  isUUID,
} from 'class-validator';
import { Type } from 'class-transformer';

class OverrideRuleDto {
  @IsString() query: string;
  @IsIn(['exact', 'contains']) match: 'exact' | 'contains';
}

class OverrideIncludeDto {
  @IsUUID() id: string;
  @IsInt() @Min(1) position: number;
}

class OverrideExcludeDto {
  @IsUUID() id: string;
}

class UpsertSynonymDto {
  /** Omit root for multi-way (all terms equivalent). Set root for one-way. */
  @IsOptional()
  @IsString()
  root?: string;

  @IsArray()
  @ArrayMinSize(1)
  @IsString({ each: true })
  synonyms: string[];
}

class UpsertOverrideDto {
  @IsDefined()
  @ValidateNested()
  @Type(() => OverrideRuleDto)
  rule: OverrideRuleDto;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => OverrideIncludeDto)
  includes?: OverrideIncludeDto[];

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => OverrideExcludeDto)
  excludes?: OverrideExcludeDto[];
}

@ApiTags('editor-search')
@Controller('editor/search')
@UseGuards(AuthGuard('jwt'), PermissionsGuard)
@Permissions(PERMISSION_SLUGS.SEARCH_CURATE)
@ApiBearerAuth('JWT')
export class SearchCurationController {
  private readonly logger = new Logger(SearchCurationController.name);

  constructor(
    private readonly searchService: SearchService,
    private readonly searchSyncService: SearchSyncService,
    private readonly access: SearchCurationAccessService,
  ) {}

  @Get('scopes')
  listScopes(@CurrentUser() user: RequestUser) {
    return this.access.listScopes(user);
  }

  private ruleId(value: string): string {
    const id = value.trim();
    if (!id || id === '.' || id === '..' || /[\\/]/.test(id)) {
      throw new BadRequestException({
        message: 'A valid rule id is required',
        code: 'VALIDATION_ERROR',
      });
    }
    return id;
  }

  private requireEnabled(): void {
    if (!this.searchService.isEnabled()) {
      throw new ServiceUnavailableException({
        message:
          'Search curation is unavailable because publication search is not enabled',
        code: 'TYPESENSE_DISABLED',
      });
    }
  }

  @Get('status')
  @ApiOperation({ summary: 'Search engine health and document count' })
  @ApiResponse({
    status: 200,
    description:
      'Returns enabled state, collection readiness, and indexed document count',
  })
  async getStatus(
    @CurrentUser() user: RequestUser,
    @Query('journal') slug?: string,
  ) {
    const journal = await this.access.resolveScope(user, slug);
    return {
      ...(await this.searchService.getStatus(journal?.slug)),
      reindexInProgress: this.searchSyncService.isReindexInProgress(),
    };
  }

  @Get('articles')
  async searchArticles(
    @CurrentUser() user: RequestUser,
    @Query('journal') slug?: string,
    @Query('q') query?: string,
  ) {
    const journal = await this.access.resolveScope(user, slug);
    return this.searchService.searchPublicationLabels(query, journal?.id);
  }

  @Get('article-labels')
  @ApiOperation({
    summary: 'Resolve published article titles by submission id',
  })
  @ApiResponse({
    status: 200,
    description: 'Array of { id, slug, title } for known published submissions',
  })
  @ApiResponse({ status: 503, description: 'Typesense is not enabled' })
  async getArticleLabels(
    @CurrentUser() user: RequestUser,
    @Query('journal') slug?: string,
    @Query('ids') ids?: string,
  ) {
    const journal = await this.access.resolveScope(user, slug);
    this.requireEnabled();
    const idList = (ids ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (idList.length > 100 || idList.some((id) => !isUUID(id))) {
      throw new BadRequestException({
        message: 'Provide up to 100 publication UUIDs',
        code: 'VALIDATION_ERROR',
      });
    }
    return this.searchService.resolvePublicationLabels(idList, journal?.id);
  }

  @Get('analytics')
  @ApiOperation({
    summary: 'Search analytics: top queries and zero-result queries',
  })
  @ApiResponse({
    status: 200,
    description:
      'Top 20 most searched terms and top 20 searches that returned no results',
  })
  @ApiResponse({ status: 503, description: 'Typesense is not enabled' })
  async getAnalytics(
    @CurrentUser() user: RequestUser,
    @Query('journal') slug?: string,
  ) {
    const journal = await this.access.resolveScope(user, slug);
    this.requireEnabled();
    return this.searchService.getAnalytics(journal?.slug);
  }

  @Post('reindex')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: 'Trigger a full search reindex (system manager only)',
  })
  @ApiResponse({
    status: 202,
    description: 'Reindex started in the background',
  })
  @ApiResponse({ status: 409, description: 'A reindex is already in progress' })
  @ApiResponse({ status: 503, description: 'Typesense is not enabled' })
  triggerReindex(@CurrentUser() user: RequestUser) {
    this.access.assertSystemManager(user);
    this.requireEnabled();
    if (this.searchSyncService.isReindexInProgress()) {
      throw new ConflictException({
        message: 'A reindex is already in progress',
        code: 'REINDEX_IN_PROGRESS',
      });
    }
    void this.searchSyncService.reindex().catch((err: unknown) => {
      this.logger.error(
        `Reindex failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    });
    return { message: 'Reindex started' };
  }

  // ── Overrides ────────────────────────────────────────────────────────────

  @Get('overrides')
  @ApiOperation({ summary: 'List all search result overrides' })
  @ApiResponse({ status: 200, description: 'Array of query override rules' })
  @ApiResponse({ status: 503, description: 'Typesense is not enabled' })
  async listOverrides(
    @CurrentUser() user: RequestUser,
    @Query('journal') slug?: string,
  ) {
    const journal = await this.access.resolveScope(user, slug);
    this.requireEnabled();
    return this.searchService.getOverrides(journal?.slug);
  }

  @Put('overrides/:id')
  @ApiOperation({ summary: 'Create or update a search result override' })
  @ApiBody({ type: UpsertOverrideDto })
  @ApiResponse({ status: 200, description: 'Saved override rule' })
  @ApiResponse({ status: 503, description: 'Typesense is not enabled' })
  async upsertOverride(
    @CurrentUser() user: RequestUser,
    @Query('journal') slug: string | undefined,
    @Param('id') id: string,
    @Body() body: UpsertOverrideDto,
  ) {
    const journal = await this.access.resolveScope(user, slug);
    this.requireEnabled();
    const articleIds = [
      ...new Set([
        ...(body.includes ?? []).map((article) => article.id),
        ...(body.excludes ?? []).map((article) => article.id),
      ]),
    ];
    const articles = await this.searchService.resolvePublicationLabels(
      articleIds,
      journal?.id,
    );
    if (articles.length !== articleIds.length) {
      throw new BadRequestException({
        message: 'Select published articles from the current search scope',
        code: 'SEARCH_ARTICLE_OUT_OF_SCOPE',
      });
    }
    return this.searchService.upsertOverride(
      this.ruleId(id),
      body,
      journal?.slug,
    );
  }

  @Delete('overrides/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a search result override' })
  @ApiResponse({ status: 204, description: 'Override deleted' })
  @ApiResponse({ status: 503, description: 'Typesense is not enabled' })
  async deleteOverride(
    @CurrentUser() user: RequestUser,
    @Query('journal') slug: string | undefined,
    @Param('id') id: string,
  ) {
    const journal = await this.access.resolveScope(user, slug);
    this.requireEnabled();
    await this.searchService.deleteOverride(this.ruleId(id), journal?.slug);
  }

  // ── Synonyms ────────────────────────────────────────────────────────────

  @Get('synonyms')
  @ApiOperation({ summary: 'List all search synonyms' })
  @ApiResponse({
    status: 200,
    description: 'Array of synonym rules (multi-way and one-way)',
  })
  @ApiResponse({ status: 503, description: 'Typesense is not enabled' })
  async listSynonyms(
    @CurrentUser() user: RequestUser,
    @Query('journal') slug?: string,
  ) {
    const journal = await this.access.resolveScope(user, slug);
    this.requireEnabled();
    return this.searchService.getSynonyms(journal?.slug);
  }

  @Put('synonyms/:id')
  @ApiOperation({ summary: 'Create or update a search synonym' })
  @ApiBody({ type: UpsertSynonymDto })
  @ApiResponse({ status: 200, description: 'Saved synonym rule' })
  @ApiResponse({ status: 503, description: 'Typesense is not enabled' })
  async upsertSynonym(
    @CurrentUser() user: RequestUser,
    @Query('journal') slug: string | undefined,
    @Param('id') id: string,
    @Body() body: UpsertSynonymDto,
  ) {
    const journal = await this.access.resolveScope(user, slug);
    this.requireEnabled();
    return this.searchService.upsertSynonym(
      this.ruleId(id),
      body,
      journal?.slug,
    );
  }

  @Delete('synonyms/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a search synonym' })
  @ApiResponse({ status: 204, description: 'Synonym deleted' })
  @ApiResponse({ status: 503, description: 'Typesense is not enabled' })
  async deleteSynonym(
    @CurrentUser() user: RequestUser,
    @Query('journal') slug: string | undefined,
    @Param('id') id: string,
  ) {
    const journal = await this.access.resolveScope(user, slug);
    this.requireEnabled();
    await this.searchService.deleteSynonym(this.ruleId(id), journal?.slug);
  }
}
