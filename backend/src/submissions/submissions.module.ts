import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Submission } from '../entities/submission.entity';
import { SubmissionFile } from '../entities/submission-file.entity';
import { ReviewAssignment } from '../entities/review-assignment.entity';
import { Review } from '../entities/review.entity';
import { ReviewDiscussion } from '../entities/review-discussion.entity';
import { ReviewDiscussionMessage } from '../entities/review-discussion-message.entity';
import { DiscussionParticipant } from '../entities/discussion-participant.entity';
import { DiscussionAttachment } from '../entities/discussion-attachment.entity';
import { CopyeditAssignment } from '../entities/copyedit-assignment.entity';
import { CopyeditNote } from '../entities/copyedit-note.entity';
import { User } from '../entities/user.entity';
import { JournalSection } from '../entities/journal-section.entity';
import { SectionEditorAssignment } from '../entities/section-editor-assignment.entity';
import { SectionEditorLink } from '../entities/section-editor.entity';
import { Journal } from '../entities/journal.entity';
import { JournalIssue } from '../entities/journal-issue.entity';
import { JournalMembership } from '../entities/journal-membership.entity';
import { SubmissionsService } from './submissions.service';
import { SubmissionAccessService } from './submission-access.service';
import { PublicationCatalogService } from './publication-catalog.service';
import { SubmissionFileService } from './submission-file.service';
import { SubmissionEventsService } from './submission-events.service';
import { ReviewWorkflowService } from './review-workflow.service';
import { ReviewDiscussionService } from './review-discussion.service';
import { CopyeditWorkflowService } from './copyedit-workflow.service';
import { SubmissionLifecycleService } from './submission-lifecycle.service';
import { SubmissionAiService } from './submission-ai.service';
import { ManuscriptAnalysisService } from './manuscript-analysis.service';
import { PreSubmitAnalysisService } from './pre-submit-analysis.service';
import { SubmissionsController } from './submissions.controller';
import { AssignmentsController } from './assignments.controller';
import {
  DiscussionsController,
  DiscussionProductionController,
} from './discussions.controller';
import { CopyeditAssignmentsController } from './copyedit-assignments.controller';
import {
  AssignmentRemindersController,
  SubmissionRemindersController,
} from './assignment-reminders.controller';
import { DocxGeneratorService } from './docx-generator.service';
import { DocxImportService } from './docx-import.service';
import { EquationRenderService } from './equation-render.service';
import { EquationOmmlService } from './equation-omml.service';
import { LanguageToolService } from './language-tool.service';
import { RemindersService } from './reminders.service';
import { SectionEditorWorkflowService } from './section-editor-workflow.service';
import { SubmissionRoutingService } from './submission-routing.service';
import { ReviewerDirectoryService } from './reviewer-directory.service';
import { JournalReviewersController } from './journal-reviewers.controller';
import { JournalReviewersService } from './journal-reviewers.service';
import { PermissionsGuard } from '../common/guards/permissions.guard';
import { JournalsModule } from '../journals/journals.module';
import { RbacModule } from '../rbac/rbac.module';
import { MessagingModule } from '../messaging/messaging.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { ManuscriptStylesModule } from '../manuscript-styles/manuscript-styles.module';
import { AiModule } from '../ai/ai.module';
import { AiJobsModule } from '../ai-jobs/ai-jobs.module';
import { UsersModule } from '../users/users.module';
import { AuthModule } from '../auth/auth.module';

@Module({
  imports: [
    JournalsModule,
    RbacModule,
    MessagingModule,
    NotificationsModule,
    ManuscriptStylesModule,
    AiModule,
    AiJobsModule,
    UsersModule,
    AuthModule,
    TypeOrmModule.forFeature([
      Submission,
      SubmissionFile,
      ReviewAssignment,
      Review,
      ReviewDiscussion,
      ReviewDiscussionMessage,
      DiscussionParticipant,
      DiscussionAttachment,
      CopyeditAssignment,
      CopyeditNote,
      User,
      JournalSection,
      SectionEditorLink,
      SectionEditorAssignment,
      Journal,
      JournalIssue,
      JournalMembership,
    ]),
  ],
  controllers: [
    SubmissionsController,
    JournalReviewersController,
    AssignmentsController,
    DiscussionsController,
    DiscussionProductionController,
    CopyeditAssignmentsController,
    AssignmentRemindersController,
    SubmissionRemindersController,
  ],
  providers: [
    SubmissionAccessService,
    PublicationCatalogService,
    SubmissionFileService,
    SubmissionEventsService,
    ReviewWorkflowService,
    ReviewDiscussionService,
    CopyeditWorkflowService,
    SubmissionLifecycleService,
    SubmissionAiService,
    ManuscriptAnalysisService,
    PreSubmitAnalysisService,
    SubmissionsService,
    RemindersService,
    DocxGeneratorService,
    DocxImportService,
    EquationRenderService,
    EquationOmmlService,
    LanguageToolService,
    SectionEditorWorkflowService,
    SubmissionRoutingService,
    ReviewerDirectoryService,
    JournalReviewersService,
    PermissionsGuard,
  ],
  exports: [
    SubmissionsService,
    PublicationCatalogService,
    SubmissionFileService,
    SubmissionAccessService,
    ReviewWorkflowService,
    CopyeditWorkflowService,
    SectionEditorWorkflowService,
  ],
})
export class SubmissionsModule {}
