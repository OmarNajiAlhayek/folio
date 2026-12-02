export const NOTIFICATION_TYPE = {
  REVIEWER_INVITED: 'reviewer_invited',
  SUBMISSION_SUBMITTED: 'submission_submitted',
  SUBMISSION_DECISION: 'submission_decision',
  SUBMISSION_UNDER_REVIEW: 'submission_under_review',
  COPYEDIT_ASSIGNED: 'copyedit_assigned',
  COPYEDIT_UNASSIGNED: 'copyedit_unassigned',
  COPYEDIT_QUERIES_SENT: 'copyedit_queries_sent',
  COPYEDIT_AUTHOR_READY: 'copyedit_author_ready',
  REVIEW_INVITATION_ACCEPTED: 'review_invitation_accepted',
  REVIEW_INVITATION_DECLINED: 'review_invitation_declined',
  REVIEW_SUBMITTED: 'review_submitted',
  EDITOR_INVITATION_CANCELLED: 'editor_invitation_cancelled',
  ROLE_INVITATION_CREATED: 'role_invitation_created',
  ROLE_REMOVED: 'role_removed',
  SUBMISSION_PUBLISHED: 'submission_published',
  SUBMISSION_RETRACTED: 'submission_retracted',
  AI_CORPUS_SIMILARITY_COMPLETED: 'ai_corpus_similarity_completed',
  AI_CORPUS_SIMILARITY_FAILED: 'ai_corpus_similarity_failed',
  SECTION_EDITOR_ASSIGNED: 'section_editor_assigned',
  REVIEW_DISCUSSION_MESSAGE: 'review_discussion_message',
  DISCUSSION_MESSAGE: 'discussion_message',
  SECTION_RECOMMENDATION_RECORDED: 'section_recommendation_recorded',
  REVIEW_FILE_RELEASED: 'review_file_released',
  ROLE_INVITATION_WITHDRAWN: 'role_invitation_withdrawn',
  JOURNAL_APPOINTMENT_REMOVED: 'journal_appointment_removed',
  JOURNAL_MANAGER_APPOINTED: 'journal_manager_appointed',
} as const;

export type NotificationType =
  (typeof NOTIFICATION_TYPE)[keyof typeof NOTIFICATION_TYPE];

export const NOTIFICATION_I18N: Record<
  NotificationType,
  { titleKey: string; bodyKey: string }
> = {
  [NOTIFICATION_TYPE.REVIEWER_INVITED]: {
    titleKey: 'Notifications.reviewerInvited.title',
    bodyKey: 'Notifications.reviewerInvited.body',
  },
  [NOTIFICATION_TYPE.SUBMISSION_SUBMITTED]: {
    titleKey: 'Notifications.submissionSubmitted.title',
    bodyKey: 'Notifications.submissionSubmitted.body',
  },
  [NOTIFICATION_TYPE.SUBMISSION_DECISION]: {
    titleKey: 'Notifications.submissionDecision.title',
    bodyKey: 'Notifications.submissionDecision.body',
  },
  [NOTIFICATION_TYPE.SUBMISSION_UNDER_REVIEW]: {
    titleKey: 'Notifications.submissionUnderReview.title',
    bodyKey: 'Notifications.submissionUnderReview.body',
  },
  [NOTIFICATION_TYPE.COPYEDIT_ASSIGNED]: {
    titleKey: 'Notifications.copyeditAssigned.title',
    bodyKey: 'Notifications.copyeditAssigned.body',
  },
  [NOTIFICATION_TYPE.COPYEDIT_UNASSIGNED]: {
    titleKey: 'Notifications.copyeditUnassigned.title',
    bodyKey: 'Notifications.copyeditUnassigned.body',
  },
  [NOTIFICATION_TYPE.COPYEDIT_QUERIES_SENT]: {
    titleKey: 'Notifications.copyeditQueries.title',
    bodyKey: 'Notifications.copyeditQueries.body',
  },
  [NOTIFICATION_TYPE.COPYEDIT_AUTHOR_READY]: {
    titleKey: 'Notifications.copyeditAuthorReady.title',
    bodyKey: 'Notifications.copyeditAuthorReady.body',
  },
  [NOTIFICATION_TYPE.REVIEW_INVITATION_ACCEPTED]: {
    titleKey: 'Notifications.reviewAccepted.title',
    bodyKey: 'Notifications.reviewAccepted.body',
  },
  [NOTIFICATION_TYPE.REVIEW_INVITATION_DECLINED]: {
    titleKey: 'Notifications.reviewDeclined.title',
    bodyKey: 'Notifications.reviewDeclined.body',
  },
  [NOTIFICATION_TYPE.REVIEW_SUBMITTED]: {
    titleKey: 'Notifications.reviewSubmitted.title',
    bodyKey: 'Notifications.reviewSubmitted.body',
  },
  [NOTIFICATION_TYPE.EDITOR_INVITATION_CANCELLED]: {
    titleKey: 'Notifications.editorInvitationCancelled.title',
    bodyKey: 'Notifications.editorInvitationCancelled.body',
  },
  [NOTIFICATION_TYPE.ROLE_INVITATION_CREATED]: {
    titleKey: 'Notifications.roleInvitation.title',
    bodyKey: 'Notifications.roleInvitation.body',
  },
  [NOTIFICATION_TYPE.ROLE_REMOVED]: {
    titleKey: 'Notifications.roleRemoved.title',
    bodyKey: 'Notifications.roleRemoved.body',
  },
  [NOTIFICATION_TYPE.SUBMISSION_PUBLISHED]: {
    titleKey: 'Notifications.submissionPublished.title',
    bodyKey: 'Notifications.submissionPublished.body',
  },
  [NOTIFICATION_TYPE.SUBMISSION_RETRACTED]: {
    titleKey: 'Notifications.submissionRetracted.title',
    bodyKey: 'Notifications.submissionRetracted.body',
  },
  [NOTIFICATION_TYPE.AI_CORPUS_SIMILARITY_COMPLETED]: {
    titleKey: 'Notifications.corpusSimilarityDone.title',
    bodyKey: 'Notifications.corpusSimilarityDone.body',
  },
  [NOTIFICATION_TYPE.AI_CORPUS_SIMILARITY_FAILED]: {
    titleKey: 'Notifications.corpusSimilarityFailed.title',
    bodyKey: 'Notifications.corpusSimilarityFailed.body',
  },
  [NOTIFICATION_TYPE.SECTION_EDITOR_ASSIGNED]: {
    titleKey: 'Notifications.sectionEditorAssigned.title',
    bodyKey: 'Notifications.sectionEditorAssigned.body',
  },
  [NOTIFICATION_TYPE.REVIEW_DISCUSSION_MESSAGE]: {
    titleKey: 'Notifications.reviewDiscussionMessage.title',
    bodyKey: 'Notifications.reviewDiscussionMessage.body',
  },
  [NOTIFICATION_TYPE.DISCUSSION_MESSAGE]: {
    titleKey: 'Notifications.discussionMessage.title',
    bodyKey: 'Notifications.discussionMessage.body',
  },
  [NOTIFICATION_TYPE.SECTION_RECOMMENDATION_RECORDED]: {
    titleKey: 'Notifications.sectionRecommendationRecorded.title',
    bodyKey: 'Notifications.sectionRecommendationRecorded.body',
  },
  [NOTIFICATION_TYPE.REVIEW_FILE_RELEASED]: {
    titleKey: 'Notifications.reviewFileReleased.title',
    bodyKey: 'Notifications.reviewFileReleased.body',
  },
  [NOTIFICATION_TYPE.ROLE_INVITATION_WITHDRAWN]: {
    titleKey: 'Notifications.roleInvitationWithdrawn.title',
    bodyKey: 'Notifications.roleInvitationWithdrawn.body',
  },
  [NOTIFICATION_TYPE.JOURNAL_APPOINTMENT_REMOVED]: {
    titleKey: 'Notifications.journalAppointmentRemoved.title',
    bodyKey: 'Notifications.journalAppointmentRemoved.body',
  },
  [NOTIFICATION_TYPE.JOURNAL_MANAGER_APPOINTED]: {
    titleKey: 'Notifications.journalManagerAppointed.title',
    bodyKey: 'Notifications.journalManagerAppointed.body',
  },
};
