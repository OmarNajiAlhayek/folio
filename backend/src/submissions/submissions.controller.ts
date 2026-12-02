import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { AuthGuard } from '@nestjs/passport';
import { Throttle } from '@nestjs/throttler';
import { FolioThrottlerGuard } from '../common/guards/folio-throttler.guard';
import { FileInterceptor } from '@nestjs/platform-express';
import { submissionFileMulterOptions } from './submission-file-multer.options';
import { createReadStream } from 'fs';
import { SubmissionsService } from './submissions.service';
import { DocxImportService } from './docx-import.service';
import { constructorDocxMulterOptions } from './constructor-docx-multer.options';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import type { RequestUser } from '../common/types/request-user';
import { CreateSubmissionDto } from './dto/create-submission.dto';
import { UpdateSubmissionDto } from './dto/update-submission.dto';
import { PublishSubmissionDto } from './dto/publish-submission.dto';
import { UpdateStatusDto } from './dto/update-status.dto';
import { SectionRecommendationDto } from './dto/section-recommendation.dto';
import { AssignReviewerDto } from './dto/assign-reviewer.dto';
import { ReviewerDirectoryService } from './reviewer-directory.service';
import { AssignCopyeditorDto } from './dto/assign-copyeditor.dto';
import { UpdateReviewMethodDto } from './dto/update-review-method.dto';
import { UpdateSubmissionFileStageDto } from './dto/update-submission-file-stage.dto';
import { UpdateReviewFileReleaseDto } from './dto/update-review-file-release.dto';
import { GenerateDocxDto } from './dto/constructor-content.dto';
import { SubmitSubmissionDto } from './dto/submit-submission.dto';
import { SuggestKeywordsPreviewDto } from './dto/suggest-keywords-preview.dto';
import type { ConstructorContent } from './constructor-content.types';
import {
  assertWordConstructorEnabled,
  WORD_CONSTRUCTOR_ENABLED,
} from './word-constructor.feature';
import { Readable } from 'stream';
import { Permissions } from '../common/decorators/permissions.decorator';
import { PermissionsGuard } from '../common/guards/permissions.guard';
import { EmailVerifiedGuard } from '../users/email-verified.guard';
import {
  PERMISSION_SLUGS,
  SUBMISSION_LIST_PERMISSIONS,
  SUBMISSION_READ_PERMISSIONS,
  EDITOR_REVIEW_CONFIG_PERMISSIONS,
} from '../rbac/permission-slugs';
import { SubmissionStatus } from '../entities/submission-status.enum';
import { SUBMISSION_FILE_KINDS } from './submission-file-kinds';

@ApiTags('submissions')
@Controller('submissions')
@UseGuards(AuthGuard('jwt'), PermissionsGuard)
@ApiBearerAuth('JWT')
export class SubmissionsController {
  constructor(
    private readonly submissionsService: SubmissionsService,
    private readonly docxImportService: DocxImportService,
    private readonly reviewerDirectoryService: ReviewerDirectoryService,
  ) {}

  @Post()
  @Permissions(PERMISSION_SLUGS.SUBMISSION_MANAGE_OWN)
  create(@CurrentUser() user: RequestUser, @Body() dto: CreateSubmissionDto) {
    return this.submissionsService.create(user.sub, dto);
  }

  /**
   * Generate a Word file directly from constructor content without requiring
   * an existing submission slug. Declared before `:slug/*` routes.
   */
  /**
   * Parse a `.docx` into `ConstructorContent` for the Word Constructor UI.
   * Declared before `:slug/*` routes.
   */
  @Post('import-docx-to-constructor')
  @UseGuards(FolioThrottlerGuard)
  @Throttle({ upload: {} })
  @Permissions(PERMISSION_SLUGS.SUBMISSION_MANAGE_OWN)
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  @UseInterceptors(FileInterceptor('file', constructorDocxMulterOptions))
  importDocxToConstructor(@UploadedFile() file: Express.Multer.File) {
    assertWordConstructorEnabled();
    if (!file?.buffer?.length) {
      throw new BadRequestException({
        message: 'Word file is required',
        code: 'VALIDATION_ERROR',
      });
    }
    return this.docxImportService.importFromBuffer(file.buffer);
  }

  @Post('generate-docx-standalone')
  @UseGuards(FolioThrottlerGuard)
  @Throttle({ docx: {} })
  @Permissions(PERMISSION_SLUGS.SUBMISSION_MANAGE_OWN)
  async generateStandaloneDocx(@Body() dto: GenerateDocxDto) {
    assertWordConstructorEnabled();
    const buffer = await this.submissionsService.generateDocxStandalone(
      dto.content as unknown as ConstructorContent,
    );
    return new StreamableFile(Readable.from(buffer), {
      type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      disposition: 'attachment; filename="constructor.docx"',
    });
  }

  /**
   * Suggest keywords from in-form metadata before a submission slug exists (new-submission wizard).
   */
  @Post('suggest-keywords-preview')
  @UseGuards(FolioThrottlerGuard)
  @Throttle({ default: {} })
  @Permissions(PERMISSION_SLUGS.SUBMISSION_MANAGE_OWN)
  suggestKeywordsPreview(
    @CurrentUser() user: RequestUser,
    @Body() dto: SuggestKeywordsPreviewDto,
  ) {
    return this.submissionsService.suggestKeywordsPreview(user, dto);
  }

  /** Journals the author picker offers. Declared before `:slug`. */
  @Get('journal-options')
  @Permissions(
    PERMISSION_SLUGS.USERS_MANAGE_ROLES,
    PERMISSION_SLUGS.SUBMISSION_MANAGE_OWN,
    PERMISSION_SLUGS.SUBMISSION_VIEW_EDITOR_QUEUE,
  )
  listJournalOptions() {
    return this.submissionsService.listJournalOptions();
  }

  @Get()
  @Permissions(...SUBMISSION_LIST_PERMISSIONS)
  findAll(@CurrentUser() user: RequestUser, @Query('status') status?: string) {
    let s: SubmissionStatus | undefined;
    if (
      status &&
      (Object.values(SubmissionStatus) as string[]).includes(status)
    ) {
      s = status as SubmissionStatus;
    }
    return this.submissionsService.findAllForUser(user, s);
  }

  @Get('author/next-actions')
  @Permissions(PERMISSION_SLUGS.SUBMISSION_MANAGE_OWN)
  listAuthorNextActions(@CurrentUser() user: RequestUser) {
    return this.submissionsService.listAuthorNextActions(user.sub);
  }

  @Get('author/manuscripts')
  @Permissions(PERMISSION_SLUGS.SUBMISSION_MANAGE_OWN)
  listAuthorManuscripts(@CurrentUser() user: RequestUser) {
    return this.submissionsService.findOwnSubmissions(user.sub);
  }

  @Post(':slug/corpus-similarity/jobs')
  @Permissions(...SUBMISSION_READ_PERMISSIONS)
  startCorpusSimilarityJob(
    @Param('slug') slug: string,
    @CurrentUser() user: RequestUser,
  ) {
    return this.submissionsService.startCorpusSimilarityJob(slug, user);
  }

  @Get(':slug/corpus-similarity/jobs/latest')
  @Permissions(...SUBMISSION_READ_PERMISSIONS)
  getLatestCorpusSimilarityJob(
    @Param('slug') slug: string,
    @CurrentUser() user: RequestUser,
  ) {
    return this.submissionsService.getLatestCorpusSimilarityJob(slug, user);
  }

  @Get(':slug/corpus-similarity/jobs/:jobId')
  @Permissions(...SUBMISSION_READ_PERMISSIONS)
  getCorpusSimilarityJob(
    @Param('slug') slug: string,
    @Param('jobId') jobId: string,
    @CurrentUser() user: RequestUser,
  ) {
    return this.submissionsService.getCorpusSimilarityJob(slug, jobId, user);
  }

  @Get(':slug/suggested-reviewers')
  @Permissions(PERMISSION_SLUGS.SUBMISSION_ASSIGN_REVIEWER)
  getSuggestedReviewers(
    @Param('slug') slug: string,
    @CurrentUser() user: RequestUser,
  ) {
    return this.submissionsService.getSuggestedReviewers(slug, user);
  }

  @Get(':slug/reviewer-directory')
  @Permissions(PERMISSION_SLUGS.SUBMISSION_ASSIGN_REVIEWER)
  getReviewerDirectory(
    @Param('slug') slug: string,
    @CurrentUser() user: RequestUser,
  ) {
    return this.reviewerDirectoryService.listForSubmission(slug, user);
  }

  @Get(':slug/reviewer-directory/:reviewerId')
  @Permissions(PERMISSION_SLUGS.SUBMISSION_ASSIGN_REVIEWER)
  getReviewerDetail(
    @Param('slug') slug: string,
    @Param('reviewerId', ParseUUIDPipe) reviewerId: string,
    @CurrentUser() user: RequestUser,
  ) {
    return this.reviewerDirectoryService.getReviewerDetail(
      slug,
      reviewerId,
      user,
    );
  }

  @Get(':slug')
  @Permissions(...SUBMISSION_READ_PERMISSIONS)
  findOne(@Param('slug') slug: string, @CurrentUser() user: RequestUser) {
    return this.submissionsService.findOneForUser(slug, user);
  }

  @Patch(':slug/review-method')
  @Permissions(...EDITOR_REVIEW_CONFIG_PERMISSIONS)
  updateReviewMethod(
    @Param('slug') slug: string,
    @CurrentUser() user: RequestUser,
    @Body() dto: UpdateReviewMethodDto,
  ) {
    return this.submissionsService.updateReviewMethod(
      slug,
      user,
      dto.reviewMethod,
    );
  }

  /**
   * Release (or revoke) a reviewer's review file to the author. Gated on
   * `submission.change_status` rather than the review-config permissions: sharing
   * reviewer feedback is a decision act, not review-package curation.
   */
  @Patch(':slug/files/:fileId/release')
  @Permissions(PERMISSION_SLUGS.SUBMISSION_CHANGE_STATUS)
  setReviewFileRelease(
    @Param('slug') slug: string,
    @Param('fileId', ParseUUIDPipe) fileId: string,
    @CurrentUser() user: RequestUser,
    @Body() dto: UpdateReviewFileReleaseDto,
  ) {
    return this.submissionsService.setReviewFileRelease(
      slug,
      fileId,
      user,
      dto.released,
    );
  }

  @Patch(':slug/files/:fileId/stage')
  @Permissions(...EDITOR_REVIEW_CONFIG_PERMISSIONS)
  updateSubmissionFileStage(
    @Param('slug') slug: string,
    @Param('fileId', ParseUUIDPipe) fileId: string,
    @CurrentUser() user: RequestUser,
    @Body() dto: UpdateSubmissionFileStageDto,
  ) {
    return this.submissionsService.updateSubmissionFileStage(
      slug,
      fileId,
      user,
      dto.fileStage,
    );
  }

  @Post(':slug/suggest-keywords')
  @UseGuards(FolioThrottlerGuard)
  @Throttle({ default: {} })
  @Permissions(PERMISSION_SLUGS.SUBMISSION_MANAGE_OWN)
  suggestKeywords(
    @Param('slug') slug: string,
    @CurrentUser() user: RequestUser,
  ) {
    return this.submissionsService.suggestKeywords(slug, user);
  }

  @Patch(':slug')
  @Permissions(PERMISSION_SLUGS.SUBMISSION_MANAGE_OWN)
  update(
    @Param('slug') slug: string,
    @CurrentUser() user: RequestUser,
    @Body() dto: UpdateSubmissionDto,
  ) {
    if (!WORD_CONSTRUCTOR_ENABLED) {
      delete dto.constructorContent;
    }
    return this.submissionsService.update(slug, user, dto);
  }

  @Post(':slug/pre-submit-analysis')
  @HttpCode(200)
  @Permissions(PERMISSION_SLUGS.SUBMISSION_MANAGE_OWN)
  runPreSubmitAnalysis(
    @Param('slug') slug: string,
    @CurrentUser() user: RequestUser,
  ) {
    return this.submissionsService.runPreSubmitAnalysis(slug, user);
  }

  @Post(':slug/pre-submit-analysis/acknowledge')
  @HttpCode(200)
  @Permissions(PERMISSION_SLUGS.SUBMISSION_MANAGE_OWN)
  acknowledgePreSubmitAnalysis(
    @Param('slug') slug: string,
    @CurrentUser() user: RequestUser,
  ) {
    return this.submissionsService.acknowledgePreSubmitAnalysis(slug, user);
  }

  @Post(':slug/submit')
  @HttpCode(200)
  @UseGuards(EmailVerifiedGuard)
  @Permissions(PERMISSION_SLUGS.SUBMISSION_MANAGE_OWN)
  submit(
    @Param('slug') slug: string,
    @CurrentUser() user: RequestUser,
    @Body() dto: SubmitSubmissionDto,
  ) {
    return this.submissionsService.submit(slug, user, {
      constructorContent: WORD_CONSTRUCTOR_ENABLED
        ? (dto.constructorContent as ConstructorContent | undefined)
        : undefined,
      useUploadedManuscript: dto.useUploadedManuscript,
      presentUploadedManuscript: dto.presentUploadedManuscript,
      presentConstructorManuscript: WORD_CONSTRUCTOR_ENABLED
        ? dto.presentConstructorManuscript
        : false,
      authorResponseToReviewers: dto.authorResponseToReviewers,
    });
  }

  @Patch(':slug/section-recommendation')
  @Permissions(PERMISSION_SLUGS.SUBMISSION_VIEW_SECTION_QUEUE)
  recordSectionRecommendation(
    @Param('slug') slug: string,
    @CurrentUser() user: RequestUser,
    @Body() dto: SectionRecommendationDto,
  ) {
    return this.submissionsService.recordSectionRecommendation(
      slug,
      user,
      dto.recommendation,
    );
  }

  @Patch(':slug/status')
  @Permissions(PERMISSION_SLUGS.SUBMISSION_CHANGE_STATUS)
  updateStatus(
    @Param('slug') slug: string,
    @CurrentUser() user: RequestUser,
    @Body() dto: UpdateStatusDto,
    @Headers('x-folio-locale') folioLocale?: string,
  ) {
    return this.submissionsService.updateStatus(
      slug,
      user,
      dto.status,
      folioLocale,
      dto.messageForAuthor,
      {
        revisionSeverity: dto.revisionSeverity,
        expectedRound: dto.expectedRound,
        expectedStatus: dto.expectedStatus,
        releaseReviewFileIds: dto.releaseReviewFileIds,
        releaseReviewIds: dto.releaseReviewIds,
      },
    );
  }

  @Post(':slug/assignments')
  @Permissions(PERMISSION_SLUGS.SUBMISSION_ASSIGN_REVIEWER)
  assignReviewer(
    @Param('slug') slug: string,
    @CurrentUser() user: RequestUser,
    @Body() dto: AssignReviewerDto,
    @Headers('x-folio-locale') folioLocale?: string,
  ) {
    return this.submissionsService.assignReviewer(
      slug,
      dto.reviewerId,
      user,
      folioLocale,
      {
        responseDueAt: dto.responseDueAt,
        expectedRound: dto.expectedRound,
        reviewDueAt: dto.reviewDueAt,
        editorInstructions: dto.editorInstructions,
      },
    );
  }

  @Get(':slug/assignments')
  @Permissions(PERMISSION_SLUGS.SUBMISSION_LIST_ASSIGNMENTS)
  listAssignments(
    @Param('slug') slug: string,
    @CurrentUser() user: RequestUser,
  ) {
    return this.submissionsService.listAssignments(slug, user);
  }

  @Get(':slug/reviews')
  @Permissions(...SUBMISSION_READ_PERMISSIONS)
  listReviews(@Param('slug') slug: string, @CurrentUser() user: RequestUser) {
    return this.submissionsService.listReviews(slug, user);
  }

  @Post(':slug/copyedit-assignments')
  @Permissions(PERMISSION_SLUGS.SUBMISSION_ASSIGN_COPYEDITOR)
  assignCopyeditor(
    @Param('slug') slug: string,
    @CurrentUser() user: RequestUser,
    @Body() dto: AssignCopyeditorDto,
  ) {
    return this.submissionsService.assignCopyeditor(
      slug,
      dto.copyeditorId,
      user,
    );
  }

  @Delete(':slug/copyedit-assignments/:assignmentId')
  @Permissions(PERMISSION_SLUGS.SUBMISSION_ASSIGN_COPYEDITOR)
  unassignCopyeditor(
    @Param('slug') slug: string,
    @Param('assignmentId', ParseUUIDPipe) assignmentId: string,
    @CurrentUser() user: RequestUser,
  ) {
    return this.submissionsService.unassignCopyeditor(slug, assignmentId, user);
  }

  @Get(':slug/copyedit-assignments')
  @Permissions(
    PERMISSION_SLUGS.SUBMISSION_VIEW_EDITOR_QUEUE,
    PERMISSION_SLUGS.SUBMISSION_VIEW_SECTION_QUEUE,
  )
  listCopyeditAssignments(
    @Param('slug') slug: string,
    @CurrentUser() user: RequestUser,
  ) {
    return this.submissionsService.listCopyeditAssignments(slug, user);
  }

  @Get(':slug/copyedit-notes')
  @Permissions(...SUBMISSION_READ_PERMISSIONS)
  listCopyeditNotes(
    @Param('slug') slug: string,
    @CurrentUser() user: RequestUser,
  ) {
    return this.submissionsService.listCopyeditNotes(slug, user);
  }

  /** Issues (الأعداد) of this submission's journal that can receive it. */
  @Get(':slug/publishable-issues')
  @Permissions(PERMISSION_SLUGS.COPYEDIT_PUBLISH)
  publishableIssues(
    @Param('slug') slug: string,
    @CurrentUser() user: RequestUser,
  ) {
    return this.submissionsService.listPublishableIssues(slug, user);
  }

  @Post(':slug/publish')
  @Permissions(PERMISSION_SLUGS.COPYEDIT_PUBLISH)
  publish(
    @Param('slug') slug: string,
    @CurrentUser() user: RequestUser,
    @Body() dto: PublishSubmissionDto,
  ) {
    return this.submissionsService.publishSubmission(
      slug,
      user,
      dto.issueId,
      dto.fileId,
    );
  }

  @Post(':slug/retract')
  @Permissions(PERMISSION_SLUGS.SUBMISSION_VIEW_EDITOR_QUEUE)
  retract(@Param('slug') slug: string, @CurrentUser() user: RequestUser) {
    return this.submissionsService.retractSubmission(slug, user);
  }

  @Post(':slug/files')
  @UseGuards(FolioThrottlerGuard)
  @Throttle({ upload: {} })
  @Permissions(PERMISSION_SLUGS.SUBMISSION_MANAGE_OWN)
  @ApiConsumes('multipart/form-data')
  @ApiQuery({
    name: 'kind',
    required: false,
    enum: SUBMISSION_FILE_KINDS,
    description: 'File kind (defaults to manuscript)',
  })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: {
        file: { type: 'string', format: 'binary' },
      },
    },
  })
  @UseInterceptors(FileInterceptor('file', submissionFileMulterOptions))
  async uploadFile(
    @Param('slug') slug: string,
    @CurrentUser() user: RequestUser,
    @Query('kind') kind: string | undefined,
    @UploadedFile() file: Express.Multer.File | undefined,
  ) {
    if (!file) {
      throw new BadRequestException({
        message: 'File is required',
        code: 'VALIDATION_ERROR',
      });
    }
    if (kind === 'manuscript_constructor') {
      assertWordConstructorEnabled();
    }
    return this.submissionsService.addFile(slug, user, file, kind);
  }

  @Get(':slug/files/:fileId')
  @Permissions(...SUBMISSION_READ_PERMISSIONS)
  async downloadFile(
    @Param('slug') slug: string,
    @Param('fileId', ParseUUIDPipe) fileId: string,
    @CurrentUser() user: RequestUser,
    @Query('reviewAssignment') assignmentSlug?: string,
  ) {
    const { file, path, downloadName } =
      await this.submissionsService.getFileForUser(
        slug,
        fileId,
        user,
        assignmentSlug,
      );
    return new StreamableFile(createReadStream(path), {
      type: file.mimeType,
      disposition: `inline; filename="${encodeURIComponent(downloadName)}"`,
    });
  }

  @Delete(':slug/files/:fileId')
  @Permissions(PERMISSION_SLUGS.SUBMISSION_MANAGE_OWN)
  deleteFile(
    @Param('slug') slug: string,
    @Param('fileId', ParseUUIDPipe) fileId: string,
    @CurrentUser() user: RequestUser,
  ) {
    return this.submissionsService.deleteFile(slug, fileId, user);
  }

  /**
   * Generate a Word file from constructor content. The content is read
   * from the request body so the result reflects the latest in-memory
   * editor state — no DB read race with debounced auto-saves.
   *
   *   ?attach=true → save the result as the submission's manuscript file
   *                  (replacing any existing) and return the file row.
   *   default      → stream the binary as a download.
   */
  @Post(':slug/reimport-attached-constructor-docx')
  @Permissions(PERMISSION_SLUGS.SUBMISSION_MANAGE_OWN)
  async reimportAttachedConstructorDocx(
    @Param('slug') slug: string,
    @CurrentUser() user: RequestUser,
  ) {
    assertWordConstructorEnabled();
    const buffer =
      await this.submissionsService.readAttachedConstructorDocxBuffer(
        slug,
        user,
      );
    return this.docxImportService.importFromBuffer(buffer);
  }

  @Post(':slug/generate-docx')
  @UseGuards(FolioThrottlerGuard)
  @Throttle({ docx: {} })
  @Permissions(PERMISSION_SLUGS.SUBMISSION_MANAGE_OWN)
  async generateDocx(
    @Param('slug') slug: string,
    @CurrentUser() user: RequestUser,
    @Body() dto: GenerateDocxDto,
    @Query('attach') attachQuery?: string,
  ) {
    assertWordConstructorEnabled();
    const attach =
      dto.attach === true || attachQuery === 'true' || attachQuery === '1';
    const attachKind =
      dto.attachKind === 'manuscript_constructor'
        ? 'manuscript_constructor'
        : 'manuscript';
    const result = await this.submissionsService.generateDocx(
      slug,
      user,
      dto.content as unknown as ConstructorContent,
      { attach, attachKind },
    );
    if (result.kind === 'attached') {
      return result.file;
    }
    return new StreamableFile(Readable.from(result.data), {
      type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      disposition: `attachment; filename="${slug}-constructor.docx"`,
    });
  }
}
