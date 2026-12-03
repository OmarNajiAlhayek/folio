'use client';

import { useCallback, useMemo } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import {
  apiErrorBundleFromTranslations,
  resolveApiErrorMessage,
  type ApiErrorMessageBundle,
} from '@/lib/api-error-message';
import {
  SUBMISSION_API_ERROR_CODES,
  submissionApiErrorMessageKey,
} from '@/lib/submission-api-error-codes';

function submissionCodeMessagesFromTranslations(
  t: (key: ReturnType<typeof submissionApiErrorMessageKey>) => string,
): Record<string, string> {
  const map: Record<string, string> = {};
  for (const code of SUBMISSION_API_ERROR_CODES) {
    map[code] = t(submissionApiErrorMessageKey(code));
  }
  return map;
}

/** Translated API error strings + `resolve(err, fallback)`. */
export function useApiErrorMessages() {
  const t = useTranslations('ApiErrors');
  const tSubmission = useTranslations('SubmissionWorkflow');
  const allowRawMessage = useLocale() === 'en';
  const messages = useMemo(() => apiErrorBundleFromTranslations(t), [t]);
  const codeMessages = useMemo(
    () => ({
      ...submissionCodeMessagesFromTranslations(tSubmission),
      JOURNAL_OUT_OF_SCOPE: t('journalOutOfScope'),
      JOURNAL_TITLES_FORBIDDEN: t('journalTitlesForbidden'),
      JOURNAL_ISSNS_FORBIDDEN: t('journalIssnsForbidden'),
      JOURNAL_DESCRIPTION_FORBIDDEN: t('journalDescriptionForbidden'),
      INVALID_ISSN: t('invalidIssn'),
      ISSN_DUPLICATE: t('duplicateIssn'),
      ISSN_IN_USE: t('issnInUse'),
      JOURNAL_APPOINTMENT_CONSENT_REQUIRED: t(
        'journalAppointmentConsentRequired',
      ),
      JOURNAL_ROLE_TAKEN: t('journalRoleTaken'),
      SELF_ADMINISTRATION_FORBIDDEN: t('selfRoleElevation'),
      INVITATION_EXPIRED: t('invitationExpired'),
      INVITATION_MISSING_JOURNAL: t('invitationMissingJournal'),
      REVIEW_INVITATION_NOT_ACCEPTED: t('reviewInvitationNotAccepted'),
      REVIEW_DISCUSSION_STATUS_FORBIDDEN: t('reviewDiscussionStatusForbidden'),
      REVIEW_DISCUSSION_LEAVE_FORBIDDEN: t('reviewDiscussionLeaveForbidden'),
      REVIEW_DISCUSSION_REORDER_FORBIDDEN: t(
        'reviewDiscussionReorderForbidden',
      ),
      SYSTEM_MANAGER_REQUIRED: t('systemManagerRequired'),
      EMAIL_NOT_VERIFIED: t('emailNotVerified'),
      INVALID_RESET_TOKEN: t('invalidResetToken'),
      INVALID_OTP: t('invalidOtp'),
      OTP_EXPIRED: t('otpExpired'),
      OTP_MAX_ATTEMPTS: t('otpMaxAttempts'),
      FILE_TOO_LARGE: t('fileTooLarge'),
    }),
    [tSubmission, t],
  );

  const resolve = useCallback(
    (err: unknown, fallback: string) =>
      resolveApiErrorMessage(
        err,
        fallback,
        messages,
        codeMessages,
        allowRawMessage,
      ),
    [messages, codeMessages, allowRawMessage],
  );

  return { messages, resolve, codeMessages, allowRawMessage };
}

export type { ApiErrorMessageBundle };
