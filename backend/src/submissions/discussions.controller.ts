import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  StreamableFile,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { AuthGuard } from '@nestjs/passport';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { isUUID } from 'class-validator';
import type { Request } from 'express';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Permissions } from '../common/decorators/permissions.decorator';
import { PermissionsGuard } from '../common/guards/permissions.guard';
import type { RequestUser } from '../common/types/request-user';
import { DiscussionStage } from '../entities/discussion-stage.enum';
import {
  PERMISSION_SLUGS,
  SUBMISSION_READ_PERMISSIONS,
} from '../rbac/permission-slugs';
import { EmailVerifiedGuard } from '../users/email-verified.guard';
import { ReviewDiscussionService } from './review-discussion.service';

const DISCUSSION_FILES = FilesInterceptor('files', 5, {
  limits: { fileSize: 5 * 1024 * 1024, fields: 6 },
});

function isAssignmentRoute(request: Request) {
  const route = request.route as { path: string };
  return route.path.includes('/assignments/');
}

function parseStage(value: unknown, request: Request) {
  if (
    isAssignmentRoute(request) &&
    (value === undefined || value === 'review')
  ) {
    return DiscussionStage.REVIEW;
  }
  if (
    typeof value !== 'string' ||
    !Object.values(DiscussionStage).includes(value as DiscussionStage) ||
    isAssignmentRoute(request)
  ) {
    throw new BadRequestException('Select a discussion stage');
  }
  return value as DiscussionStage;
}

function parseIds(value: unknown): string[] {
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value) as unknown;
    } catch {
      throw new BadRequestException('Invalid participant identifiers');
    }
  }
  if (
    !Array.isArray(value) ||
    value.length > 250 ||
    !value.every((id: unknown) => typeof id === 'string' && isUUID(id))
  ) {
    throw new BadRequestException('Invalid identifiers');
  }
  return value as string[];
}

function parseEntry(
  raw: Record<string, unknown>,
  files: Express.Multer.File[] | undefined,
) {
  const { body, requestId } = raw;
  if (
    typeof body !== 'string' ||
    body.length > 50_000 ||
    (requestId !== undefined &&
      (typeof requestId !== 'string' || !isUUID(requestId)))
  ) {
    throw new BadRequestException('Invalid discussion message');
  }
  return { body, requestId, files };
}

function parseDraft(
  raw: Record<string, unknown>,
  files: Express.Multer.File[] | undefined,
) {
  if (typeof raw.subject !== 'string' || raw.subject.length > 500) {
    throw new BadRequestException('Invalid discussion subject');
  }
  const round = raw.expectedRound;
  if (
    round !== undefined &&
    (typeof round !== 'string' ||
      !/^\d+$/.test(round) ||
      !Number.isSafeInteger(Number(round)))
  ) {
    throw new BadRequestException('Invalid review round');
  }
  return {
    ...parseEntry(raw, files),
    subject: raw.subject,
    expectedRound: round === undefined ? undefined : Number(round),
    participantIds:
      raw.participantIds === undefined
        ? undefined
        : parseIds(raw.participantIds),
  };
}

@ApiTags('discussions')
@Controller(['submissions/:slug/discussions', 'assignments/:slug/discussions'])
@UseGuards(AuthGuard('jwt'), PermissionsGuard)
@Permissions(
  ...SUBMISSION_READ_PERMISSIONS,
  PERMISSION_SLUGS.ASSIGNMENT_VIEW_OWN,
)
@ApiBearerAuth('JWT')
export class DiscussionsController {
  constructor(private readonly discussions: ReviewDiscussionService) {}

  private scope(request: Request, actor: RequestUser) {
    const slug = request.params.slug;
    if (typeof slug !== 'string') throw new BadRequestException('Invalid slug');
    return this.discussions.scope(slug, actor, isAssignmentRoute(request));
  }

  @Get('stages')
  async stages(@Req() req: Request, @CurrentUser() actor: RequestUser) {
    const scope = await this.scope(req, actor);
    return isAssignmentRoute(req)
      ? [DiscussionStage.REVIEW]
      : this.discussions.stages(scope);
  }

  @Get('candidates')
  async candidates(
    @Req() req: Request,
    @CurrentUser() actor: RequestUser,
    @Query('stage') stage: string,
  ) {
    return this.discussions.candidates(
      await this.scope(req, actor),
      parseStage(stage, req),
    );
  }

  @Get()
  async list(
    @Req() req: Request,
    @CurrentUser() actor: RequestUser,
    @Query('stage') stage: string,
  ) {
    return this.discussions.list(
      await this.scope(req, actor),
      parseStage(stage, req),
    );
  }

  @Post()
  @UseGuards(EmailVerifiedGuard)
  @UseInterceptors(DISCUSSION_FILES)
  async create(
    @Req() req: Request,
    @CurrentUser() actor: RequestUser,
    @Body() raw: Record<string, unknown>,
    @UploadedFiles() files?: Express.Multer.File[],
  ) {
    const draft = parseDraft(raw ?? {}, files);
    return this.discussions.create(
      await this.scope(req, actor),
      parseStage(raw?.stage, req),
      draft,
    );
  }

  @Patch('order')
  @HttpCode(204)
  @UseGuards(EmailVerifiedGuard)
  async reorder(
    @Req() req: Request,
    @CurrentUser() actor: RequestUser,
    @Body() raw: Record<string, unknown>,
  ) {
    return this.discussions.reorder(
      await this.scope(req, actor),
      parseStage(raw?.stage, req),
      parseIds(raw?.ids),
    );
  }

  @Get(':id/candidates')
  async editCandidates(
    @Req() req: Request,
    @CurrentUser() actor: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.discussions.candidates(
      await this.scope(req, actor),
      DiscussionStage.REVIEW,
      id,
    );
  }

  @Get(':id')
  async get(
    @Req() req: Request,
    @CurrentUser() actor: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.discussions.get(await this.scope(req, actor), id);
  }

  @Patch(':id')
  @UseGuards(EmailVerifiedGuard)
  @UseInterceptors(DISCUSSION_FILES)
  async edit(
    @Req() req: Request,
    @CurrentUser() actor: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: Record<string, unknown>,
    @UploadedFiles() files?: Express.Multer.File[],
  ) {
    return this.discussions.edit(
      await this.scope(req, actor),
      id,
      parseDraft(raw ?? {}, files),
    );
  }

  @Post(':id/messages')
  @UseGuards(EmailVerifiedGuard)
  @UseInterceptors(DISCUSSION_FILES)
  async reply(
    @Req() req: Request,
    @CurrentUser() actor: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: Record<string, unknown>,
    @UploadedFiles() files?: Express.Multer.File[],
  ) {
    return this.discussions.reply(
      await this.scope(req, actor),
      id,
      parseEntry(raw ?? {}, files),
    );
  }

  @Patch(':id/status')
  @HttpCode(204)
  @UseGuards(EmailVerifiedGuard)
  async status(
    @Req() req: Request,
    @CurrentUser() actor: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body('closed') closed: unknown,
  ) {
    if (typeof closed !== 'boolean')
      throw new BadRequestException('Invalid discussion status');
    return this.discussions.setClosed(await this.scope(req, actor), id, closed);
  }

  @Delete(':id')
  @HttpCode(204)
  @UseGuards(EmailVerifiedGuard)
  async remove(
    @Req() req: Request,
    @CurrentUser() actor: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.discussions.remove(await this.scope(req, actor), id);
  }

  @Delete(':id/messages/:messageId')
  @HttpCode(204)
  @UseGuards(EmailVerifiedGuard)
  async removeReply(
    @Req() req: Request,
    @CurrentUser() actor: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('messageId', ParseUUIDPipe) messageId: string,
  ) {
    return this.discussions.remove(await this.scope(req, actor), id, messageId);
  }

  @Delete(':id/participants/me')
  @HttpCode(204)
  @UseGuards(EmailVerifiedGuard)
  async leave(
    @Req() req: Request,
    @CurrentUser() actor: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.discussions.leave(await this.scope(req, actor), id);
  }

  @Get(':id/attachments/:attachmentId')
  async download(
    @Req() req: Request,
    @CurrentUser() actor: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('attachmentId', ParseUUIDPipe) attachmentId: string,
  ) {
    const file = await this.discussions.download(
      await this.scope(req, actor),
      id,
      attachmentId,
    );
    const filename = encodeURIComponent(file.originalName).replace(
      /['()*]/g,
      (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
    );
    return new StreamableFile(file.contents, {
      type: 'application/octet-stream',
      disposition: `attachment; filename*=UTF-8''${filename}`,
    });
  }
}

@ApiTags('submissions')
@Controller('submissions/:slug/production')
@UseGuards(AuthGuard('jwt'), PermissionsGuard)
@Permissions(PERMISSION_SLUGS.COPYEDIT_PUBLISH)
@ApiBearerAuth('JWT')
export class DiscussionProductionController {
  constructor(private readonly discussions: ReviewDiscussionService) {}

  @Post()
  @UseGuards(EmailVerifiedGuard)
  async start(
    @Param('slug') slug: string,
    @CurrentUser() actor: RequestUser,
    @Body('participantIds') value: unknown,
  ) {
    return this.discussions.startProduction(
      await this.discussions.scope(slug, actor),
      parseIds(value),
    );
  }
}
