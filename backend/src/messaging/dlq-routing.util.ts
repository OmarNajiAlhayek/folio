import type { GetMessage } from 'amqplib';
import { AI_ROUTING_KEY } from '@folio/shared/contracts/ai-events';
import { ROUTING_KEY } from '@folio/shared/contracts/email-events';

const EVENT_TYPE_TO_ROUTING: Record<string, string> = {
  ReviewerInvited: ROUTING_KEY.reviewerInvited,
  ReminderDue: ROUTING_KEY.reminderDue,
  CopyeditAssigned: ROUTING_KEY.copyeditAssigned,
  CopyeditQueriesSent: ROUTING_KEY.copyeditQueriesSent,
  CopyeditAuthorReady: ROUTING_KEY.copyeditAuthorReady,
  DiscussionMessage: ROUTING_KEY.discussionMessage,
  SubmissionSubmitted: ROUTING_KEY.submissionSubmitted,
  SubmissionDecision: ROUTING_KEY.submissionDecision,
  SubmissionUnderReview: ROUTING_KEY.submissionUnderReview,
  SubmissionPublished: ROUTING_KEY.submissionPublished,
  ReviewSubmitted: ROUTING_KEY.reviewSubmitted,
  ReviewInvitationAccepted: ROUTING_KEY.reviewInvitationAccepted,
  ReviewInvitationDeclined: ROUTING_KEY.reviewInvitationDeclined,
  RoleInvitationCreated: ROUTING_KEY.roleInvitation,
  RoleRemoved: ROUTING_KEY.roleInvitation,
  AuthVerificationOtp: ROUTING_KEY.authVerificationOtp,
  AuthPasswordReset: ROUTING_KEY.authPasswordReset,
  AuthRegistrationWelcome: ROUTING_KEY.authRegistrationWelcome,
  SimilarityIndexRequested: AI_ROUTING_KEY.similarityIndexRequested,
  CorpusSimilarityRequested: AI_ROUTING_KEY.corpusSimilarityRequested,
};

type XDeathEntry = {
  queue?: string;
  reason?: string;
  'routing-keys'?: string[];
  exchange?: string;
};

/**
 * Resolve the original topic routing key for a DLQ message so it can be
 * republished to `folio.events`.
 */
export function routingKeyFromDlqMessage(msg: GetMessage): string | null {
  const headers = msg.properties.headers ?? {};
  const deaths = headers['x-death'] as XDeathEntry[] | undefined;
  if (Array.isArray(deaths)) {
    for (const death of deaths) {
      const keys = death['routing-keys'];
      if (keys?.length) {
        const key = keys[0];
        if (key && !key.endsWith('.dead')) {
          return key;
        }
      }
    }
  }

  try {
    const body = JSON.parse(msg.content.toString('utf8')) as { type?: string };
    if (body.type && EVENT_TYPE_TO_ROUTING[body.type]) {
      return EVENT_TYPE_TO_ROUTING[body.type];
    }
  } catch {
    /* ignore parse errors */
  }

  const rk = msg.fields.routingKey;
  if (rk && !rk.endsWith('.dead') && rk !== '#' && !rk.includes('.dlq')) {
    return rk;
  }

  return null;
}
