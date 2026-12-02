'use client';

import { useLocale, useTranslations } from 'next-intl';
import {
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
  useId,
} from 'react';
import {
  FileText,
  Image as ImageIcon,
  Paperclip,
  Table,
  TriangleAlert,
} from 'lucide-react';
import { Link, usePathname, useRouter } from '@/i18n/navigation';
import { useParams, useSearchParams } from 'next/navigation';
import { useJournalOptions } from '@/lib/queries/journals';
import { apiBlob, apiJson, apiUpload, ApiError } from '@/lib/api';
import {
  ACCEPT_FIGURE,
  ACCEPT_MANUSCRIPT,
  ACCEPT_SUPPLEMENTARY,
} from '@/lib/upload-accept';
import { ApiErrorState } from '@/components/api-error-state';
import { ReviewConsensusPanel } from '@/components/ReviewConsensusPanel';
import { SectionAssignmentPanel } from '@/components/section-assignment-panel';
import { SubmissionStatusTimeline } from '@/components/submission-status-timeline';
import { EditorAssignmentDiscussion } from '@/components/EditorAssignmentDiscussion';
import {
  WorkflowDiscussions,
  ReviewRoundDiscussions,
} from '@/components/WorkflowDiscussions';
import { ReviewRounds } from '@/components/submissions/ReviewRounds';
import { getReviewRoundHistory, parseReviewRound } from '@/lib/review-rounds';
import { Spinner } from '@/components/ui/spinner';
import { Skeleton } from '@/components/ui/skeleton';
import { SkeletonLoadingStatus } from '@/components/ui/skeleton-loading-status';
import { Button } from '@/components/ui/button';
import { FileDropZone } from '@/components/ui/file-drop-zone';
import { DocxFormatReport } from '@/components/submissions/DocxFormatReport';
import { toast } from '@/lib/toast';
import { getApiErrorKind } from '@/lib/api-error-message';
import { useApiErrorMessages } from '@/lib/use-api-error-messages';
import { useToastApiError } from '@/lib/use-toast-api-error';
import {
  canManageAssignmentReminders,
  canManageOwnSubmissions,
  PERMISSION_SLUGS,
} from '@/lib/permissions';
import { reminderRescheduleInputValue } from '@/lib/reminder-datetime-local';
import {
  fromIsoDay,
  fromLocalDateTime,
  toIsoDay,
  toLocalDateTime,
} from '@/lib/iso-day';
import { DatePicker, DateTimePicker } from '@/components/ui/date-picker';
import {
  useSubmissionDetail,
  type SubmissionDetailPayload,
  type SubmissionRecord,
  type ReviewForEditor,
  type ReviewForAuthor,
  type RevisionSeverity,
  type SubmissionFileRow,
} from '@/lib/queries/submissions';
import { SimpleSelect } from '@/components/ui/select';
import {
  assignmentStatusLabel,
  assignmentStatusPillClass,
  revisionSeverityLabel,
  statusPillClass,
  submissionStatusLabel,
  submissionQueueShellCls,
} from '@/lib/submission-list-ui';
import { PAGE_SHELL_NARROW } from '@/lib/page-shell';
import {
  assignReviewerSchema,
  fileExceedsUploadLimit,
  formatZodIssues,
  joinValidationBulletList,
  MAX_UPLOAD_MB,
  REVISION_SEVERITIES,
  safeParseResult,
  updateSubmissionStatusSchema,
} from '@/lib/validation';
import {
  fileKindsForSubmissionDetail,
  SubmissionMetadataDisplay,
  SubmissionMetadataForm,
  type ContributorRow,
  type MetadataDisplayInitial,
  type SubmissionMetadataFormHandle,
} from './submission-workflow-forms';
import { ConstructorManuscriptRow } from '@/components/constructor/ConstructorManuscriptRow';
import { ReviewManuscriptPresentationPicker } from '@/components/constructor/ReviewManuscriptPresentationPicker';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { CircularProgress } from '@/components/ui/circular-progress';
import { constructorDraftHasMeaningfulContent } from '@/lib/constructor-import-merge';
import {
  CONSTRUCTOR_ENTRY_POINTS_ENABLED,
  visibleFileKind,
} from '@/lib/constructor-entry-points';
import { resolveConstructorDocxFileName } from '@/lib/constructor-docx-filename';
import {
  type ReviewManuscriptPresentation,
  detectManuscriptSources,
  readReviewManuscriptPresentation,
  resolveDefaultReviewManuscriptPresentation,
  presentationIsValid,
  presentationWithoutHiddenConstructor,
  writeReviewManuscriptPresentation,
} from '@/lib/review-manuscript-presentation';
import {
  useInvalidateSubmissionDetail,
  useInvalidateSubmissionsList,
  usePatchSubmission,
} from '@/lib/queries/submissions';
import { CopyeditSection } from '@/components/copyedit/CopyeditSection';
import { GuideLink } from '@/components/guide-link';
import { CorpusSimilarityPanel } from '@/components/corpus-similarity-panel';
import { ReviewerSuggestionsPanel } from '@/components/reviewer-suggestions-panel';
import {
  ReviewerPickerField,
  useSelectedReviewer,
} from '@/components/reviewer-browser/reviewer-picker-field';
import { ReviewerStatsDialog } from '@/components/reviewer-browser/reviewer-stats-dialog';
import { useInvalidateReviewerDirectory } from '@/lib/queries/reviewers';
import type {
  ConstructorContent,
  ConstructorValidationError,
} from '@/lib/constructor-content.types';
import { submitSubmissionForReview } from '@/lib/constructor-manuscript';
import { stashConstructorSubmitErrors } from '@/lib/constructor-submit-errors';
import { editorStatusOptions } from '@/lib/editor-status-transitions';
import { isEditorDecisionStatus } from '@/lib/editor-decision-statuses';
import { submissionAllowsReviewConfiguration } from '@/lib/submission-review-phase';
import {
  apiCodeToFieldErrors,
  collectSubmitReadinessErrors,
  fileFieldKey,
  fileRowCls,
  hasFieldError,
  scrollToFirstFieldError,
  type SubmitReadinessContributor,
} from '@/lib/submission-field-errors';
import { SUBMISSION_API_ERROR_CODES } from '@/lib/submission-api-error-codes';
import { ManuscriptValidationPanel } from '@/components/manuscript-validation/ManuscriptValidationPanel';
import {
  PRE_SUBMIT_API_ERROR_CODES,
  PRE_SUBMIT_VALIDATION_FIELD,
} from '@/lib/pre-submit-validation';
import { usePreSubmitValidation } from '@/lib/use-pre-submit-validation';

type FileRow = SubmissionRecord['files'] extends Array<infer R> | undefined
  ? R
  : never;

type SubmissionDetail = SubmissionRecord;

type AssignmentRow = SubmissionDetailPayload['editorAssignmentRows'][number];

type ReminderAdminRow =
  SubmissionDetailPayload['assignmentReminders'][string][number];

function getFileIcon(kind: string) {
  if (kind === 'table') {
    return (
      <Table
        className="size-5 shrink-0 text-emerald-600 dark:text-emerald-400"
        strokeWidth={2}
        aria-hidden
      />
    );
  }
  if (kind === 'figure') {
    return (
      <ImageIcon
        className="size-5 shrink-0 text-blue-600 dark:text-blue-400"
        strokeWidth={2}
        aria-hidden
      />
    );
  }
  if (kind === 'supplementary') {
    return (
      <Paperclip
        className="size-5 shrink-0 text-amber-600 dark:text-amber-400"
        strokeWidth={2}
        aria-hidden
      />
    );
  }
  return (
    <FileText
      className="size-5 shrink-0 text-accent/80 dark:text-accent/60"
      strokeWidth={2}
      aria-hidden
    />
  );
}

function SubmissionFileRow({
  f,
  showRemove,
  busy,
  onDownload,
  onRemove,
  t,
  tWf,
  softRows,
  showWorkflowStageBadge,
  showPublicBadge,
  editorCanTogglePackage,
  onTogglePackage,
}: {
  f: FileRow;
  showRemove: boolean;
  busy: boolean;
  onDownload: (f: FileRow) => void;
  onRemove?: (fileId: string) => void;
  t: (key: string) => string;
  tWf: (key: string) => string;
  softRows?: boolean;
  showWorkflowStageBadge?: boolean;
  showPublicBadge?: boolean;
  editorCanTogglePackage?: boolean;
  onTogglePackage?: (f: FileRow) => void;
}) {
  const tk = tWf as unknown as (k: string) => string;
  const stage = f.fileStage === 'review' ? 'review' : 'submission';
  const rowCls = softRows
    ? 'group flex flex-wrap items-center justify-between gap-3 rounded-xl border border-ink/10 bg-paper/60 p-4 shadow-2xs hover:border-accent-2/20 hover:bg-paper/80 transition-all duration-200'
    : 'group flex flex-wrap items-center justify-between gap-3 border-b border-ink/10 py-4 last:border-b-0 hover:bg-ink/[0.01] px-2 rounded-lg transition-colors';
  return (
    <li className={rowCls}>
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <div className="flex size-9 items-center justify-center rounded-xl bg-ink/5 dark:bg-white/5 transition-colors group-hover:bg-accent/5 dark:group-hover:bg-accent/10">
          {getFileIcon(f.kind || 'manuscript')}
        </div>
        <div className="min-w-0 flex-1 text-start">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="rounded bg-ink/8 px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-wider text-ink/70 font-semibold">
              {tk(`fileKind_${visibleFileKind(f.kind)}`)}
            </span>
            {showWorkflowStageBadge ? (
              <span className="rounded bg-accent/10 px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-wider text-accent font-semibold">
                {t(`fileStage_${stage}`)}
              </span>
            ) : null}
            {showPublicBadge && f.isPublic ? (
              <span className="rounded bg-emerald-100 dark:bg-emerald-950/40 px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-wider text-emerald-900/90 dark:text-emerald-300 font-semibold">
                {t('filePublicBadge')}
              </span>
            ) : null}
          </div>
          <p
            className="mt-1 truncate text-sm font-medium text-ink transition-colors group-hover:text-accent"
            title={f.displayName ?? f.originalName}
          >
            {/* Released reviewer files carry an anonymized displayName. */}
            {f.displayName ?? f.originalName}
          </p>
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        <Button
          variant="secondary"
          size="sm"
          disabled={busy}
          onClick={() => onDownload(f)}
        >
          {t('download')}
        </Button>
        {editorCanTogglePackage && onTogglePackage ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => onTogglePackage(f)}
            className="inline-flex items-center justify-center rounded-xl border border-accent/20 bg-accent/[0.04] px-3 py-1.5 text-xs font-semibold text-accent shadow-2xs hover:bg-accent/[0.08] active:scale-[0.98] transition-all duration-150 disabled:opacity-50"
          >
            {stage === 'review'
              ? t('toggleReviewPackageExclude')
              : t('toggleReviewPackageInclude')}
          </button>
        ) : null}
        {showRemove && (
          <Button
            variant="danger-soft"
            size="sm"
            disabled={busy}
            onClick={() => onRemove?.(f.id)}
            title={t('removeFile')}
          >
            × {t('removeFile')}
          </Button>
        )}
      </div>
    </li>
  );
}

function recommendationLabel(
  r: string,
  tCommon: (key: string) => string,
): string {
  switch (r) {
    case 'accept':
      return tCommon('recAccept');
    case 'reject':
      return tCommon('recReject');
    case 'revisions':
      return tCommon('recRevisions');
    case 'resubmit_for_review':
      return tCommon('recResubmitForReview');
    case 'resubmit_elsewhere':
      return tCommon('recResubmitElsewhere');
    case 'see_comments':
      return tCommon('recSeeComments');
    default:
      return tCommon('recRevisions');
  }
}

function parseInvalidStatusTransition(
  err: ApiError,
): { from: string; to: string } | null {
  if (err.code === 'INVALID_STATUS_TRANSITION') {
    const from = String(err.details?.fromStatus ?? '');
    const to = String(err.details?.toStatus ?? '');
    if (from && to) return { from, to };
  }
  const match = err.message.match(/^Cannot transition from (\S+) to (\S+)$/);
  if (match) return { from: match[1], to: match[2] };
  return null;
}

const REMINDER_MIN_LEAD_MS = 120_000;

function SubmissionDetailSkeleton() {
  const t = useTranslations('SubmissionDetail');
  return (
    <main className={PAGE_SHELL_NARROW} aria-busy="true">
      <SkeletonLoadingStatus label={t('loading')} />
      {/* Hero header card */}
      <div className="rounded-2xl border border-ink/10 p-6 sm:p-8 space-y-4">
        <Skeleton className="h-3 w-16" />
        <div className="mt-4 space-y-3">
          <div className="flex gap-2">
            <Skeleton className="h-5 w-20 rounded" />
            <Skeleton className="h-5 w-24 rounded-full" />
          </div>
          <Skeleton className="h-8 w-3/4 max-w-xl rounded-xl" />
          <Skeleton className="h-4 w-52" />
        </div>
      </div>

      {/* Two-column grid */}
      <div className="mt-8 grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Main col */}
        <div className="lg:col-span-8 space-y-6">
          <div className="rounded-xl border border-ink/10 p-6 space-y-4">
            <Skeleton className="h-5 w-36 rounded-xl" />
            <Skeleton className="h-3 w-full" />
            <Skeleton className="h-3 w-4/5" />
            <Skeleton className="h-3 w-3/5" />
          </div>
          <div className="rounded-xl border border-ink/10 p-6 space-y-3">
            <Skeleton className="h-5 w-28 rounded-xl" />
            {[1, 2].map((i) => (
              <div
                key={i}
                className="flex items-center gap-3 py-3 border-b border-ink/[0.05]"
              >
                <Skeleton className="size-9 rounded-xl shrink-0" />
                <div className="flex-1 space-y-1">
                  <Skeleton className="h-4 w-48" />
                  <Skeleton className="h-3 w-24" />
                </div>
                <Skeleton className="h-8 w-20 rounded-xl" />
              </div>
            ))}
          </div>
        </div>

        {/* Sidebar */}
        <div className="lg:col-span-4 space-y-6">
          <div className="rounded-2xl border border-ink/10 p-6 space-y-4">
            <Skeleton className="h-5 w-32 rounded-xl" />
            <Skeleton className="size-16 rounded-full mx-auto" />
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="flex items-center gap-3">
                <Skeleton className="size-5 rounded-full shrink-0" />
                <div className="flex-1 space-y-1">
                  <Skeleton className="h-3 w-36" />
                  <Skeleton className="h-2.5 w-24" />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </main>
  );
}

export default function SubmissionDetailPage() {
  return (
    <Suspense fallback={<SubmissionDetailSkeleton />}>
      <SubmissionDetail />
    </Suspense>
  );
}

function SubmissionDetail() {
  const t = useTranslations('SubmissionDetail');
  const tRound = useTranslations('ReviewRounds');
  const searchParams = useSearchParams();
  const tManuscript = useTranslations('ConstructorManuscript');
  const tWf = useTranslations('SubmissionWorkflow');
  const tSub = useTranslations('Submissions');
  const tCommon = useTranslations('Common');
  const tUi = useTranslations('UI');
  const tAssign = useTranslations('Assignments');
  const tReviewerBrowser = useTranslations('ReviewerBrowser');
  const tv = useTranslations('Validation');
  const locale = useLocale();
  const { data: journalOptions } = useJournalOptions();
  const params = useParams();
  const slug = params.slug as string;
  const pathname = usePathname();
  const router = useRouter();
  const fileInputId = useId();
  const reviewMethodSelectId = useId();
  const invalidateDetail = useInvalidateSubmissionDetail();
  const invalidateSubmissionsList = useInvalidateSubmissionsList();
  const patchSubmission = usePatchSubmission(slug);
  const { resolve: resolveApiError, codeMessages } = useApiErrorMessages();
  const tApi = useTranslations('ApiErrors');
  const showApiError = useToastApiError();
  const detailQuery = useSubmissionDetail(slug, true);
  const detail = detailQuery.data;
  const me = detail?.me ?? null;
  const sub = detail?.sub ?? null;
  const resolvedSubmissionId = sub?.id;
  useEffect(() => {
    if (!resolvedSubmissionId) return;
    const hash = window.location.hash;
    if (hash === '#review-rounds' || hash === '#copyediting') {
      document.getElementById(hash.slice(1))?.scrollIntoView();
    }
  }, [resolvedSubmissionId]);
  const reviewsError = detail?.reviewsLoadFailed
    ? t('reviewsLoadFailed')
    : null;
  const activeRound = sub?.revisionRound ?? 0;
  const roundHistory = getReviewRoundHistory(sub);
  const allAssignments = detail?.editorAssignmentRows ?? [];
  const assignmentRounds = new Map(
    allAssignments.map((a) => [a.id, a.round ?? 0]),
  );
  const reviewRoundFiles = sub?.reviewRoundFiles ?? [];
  const allReviews = detail?.editorReviews ?? [];
  const visibleAuthorReviews = detail?.authorReviews ?? [];
  const feedbackFiles = (sub?.files ?? []).filter(
    (file) => file.kind === 'review_response',
  );
  const roundNumbers = Array.from(
    { length: activeRound + 1 },
    (_, index) => activeRound - index,
  );
  const requestedRound = parseReviewRound(searchParams.get('reviewRound'));
  const selectedRound =
    requestedRound !== null && requestedRound <= activeRound
      ? requestedRound
      : activeRound;
  const isActiveRound = selectedRound === activeRound;
  const editorAssignmentRows = allAssignments.filter(
    (a) => (a.round ?? 0) === selectedRound,
  );
  const editorReviews = allReviews.filter(
    (review) =>
      (review.assignment?.round ??
        assignmentRounds.get(review.assignmentId) ??
        0) === selectedRound,
  );
  const authorReviews = visibleAuthorReviews.filter(
    (review) => (review.round ?? 0) === selectedRound,
  );
  const shareableReviews = editorReviews.filter(
    (review) => !review.releasedToAuthorAt && review.commentsForAuthor.trim(),
  );
  const reviewerResponseFiles = feedbackFiles.filter(
    (file) =>
      (file.round ??
        assignmentRounds.get(file.reviewAssignmentId ?? '') ??
        0) === selectedRound,
  );
  const roundFiles = reviewRoundFiles.filter(
    (file) => file.round === selectedRound,
  );
  const selectedHistory = roundHistory.get(selectedRound);

  function selectReviewRound(round: number) {
    const url = new URL(window.location.href);
    url.searchParams.set('reviewRound', String(round + 1));
    if (url.hash.startsWith('#discussion-')) url.hash = '';
    window.history.pushState(null, '', url);
  }
  const assignmentReminders = detail?.assignmentReminders ?? {};
  const reminderLoadFailedByAssignment =
    detail?.reminderLoadFailedByAssignment ?? {};
  const canManageReminders = me
    ? canManageAssignmentReminders(me.permissions)
    : false;
  const loadError = detailQuery.isError
    ? resolveApiError(detailQuery.error, t('loadFailed'))
    : null;
  const [validationError, setValidationError] = useState<string | null>(null);
  const [submitFieldErrors, setSubmitFieldErrors] = useState<Set<string>>(
    () => new Set(),
  );

  const clearSubmitFieldError = useCallback((key: string) => {
    setSubmitFieldErrors((prev) => {
      if (!prev.has(key)) return prev;
      const next = new Set(prev);
      next.delete(key);
      return next;
    });
  }, []);
  const [reviewerPick, setReviewerPick] = useState('');
  const selectedReviewer = useSelectedReviewer(slug, reviewerPick);
  const invalidateReviewerDirectory = useInvalidateReviewerDirectory();
  const [statsReviewerId, setStatsReviewerId] = useState<string | null>(null);
  const [assignResponseDue, setAssignResponseDue] = useState('');
  const [assignReviewDue, setAssignReviewDue] = useState('');
  const [assignEditorInstructions, setAssignEditorInstructions] = useState('');
  const [statusPick, setStatusPick] = useState('');
  const [decisionConfirmationRound, setDecisionConfirmationRound] = useState<
    number | null
  >(null);
  const [messageForAuthor, setMessageForAuthor] = useState('');
  const [revisionSeverity, setRevisionSeverity] = useState<
    RevisionSeverity | ''
  >('');
  const [releaseFileIds, setReleaseFileIds] = useState<string[]>([]);
  const [releaseReviewIds, setReleaseReviewIds] = useState<string[]>([]);
  const [authorResponseToReviewers, setAuthorResponseToReviewers] =
    useState('');
  const [busy, setBusy] = useState(false);
  const [uploadingName, setUploadingName] = useState<string | null>(null);
  const [reminderRescheduleAt, setReminderRescheduleAt] = useState<
    Record<string, string>
  >({});
  const [pendingRemoveFileId, setPendingRemoveFileId] = useState<string | null>(
    null,
  );
  const [clearConstructorOpen, setClearConstructorOpen] = useState(false);
  const [retractConfirmOpen, setRetractConfirmOpen] = useState(false);
  const [reviewPresentation, setReviewPresentation] =
    useState<ReviewManuscriptPresentation>({
      presentUploaded: true,
      presentConstructor: false,
    });
  const metadataFormRef = useRef<SubmissionMetadataFormHandle>(null);

  const serverStatus = sub?.status ?? '';
  useEffect(() => {
    if (serverStatus) setStatusPick(String(serverStatus));
  }, [serverStatus]);

  useEffect(() => {
    setDecisionConfirmationRound(null);
    setMessageForAuthor('');
    setRevisionSeverity('');
    setReleaseFileIds([]);
    setReleaseReviewIds([]);
    setReviewerPick('');
    setAssignResponseDue('');
    setAssignReviewDue('');
    setAssignEditorInstructions('');
  }, [activeRound]);

  const toastedReviewsRef = useRef(false);
  useEffect(() => {
    if (!reviewsError) {
      toastedReviewsRef.current = false;
      return;
    }
    if (toastedReviewsRef.current) return;
    toastedReviewsRef.current = true;
    toast.error(reviewsError, { id: 'submission-reviews-load' });
  }, [reviewsError]);

  useEffect(() => {
    if (!sub) return;
    const sources = detectManuscriptSources({
      files: sub.files,
      constructorContent: sub.constructorContent,
    });
    const stored = readReviewManuscriptPresentation(sub.slug);
    const fromServer = sub.reviewManuscriptPresentation as
      | ReviewManuscriptPresentation
      | null
      | undefined;
    const next = presentationWithoutHiddenConstructor(
      (fromServer && presentationIsValid(fromServer, sources)
        ? fromServer
        : null) ??
        stored ??
        resolveDefaultReviewManuscriptPresentation(sources),
    );
    setReviewPresentation(next);
  }, [
    sub?.slug,
    sub?.updatedAt,
    sub?.constructorContent,
    sub?.files,
    sub?.reviewManuscriptPresentation,
  ]);

  const draftManuscriptSources = detectManuscriptSources({
    files: sub?.files ?? [],
    constructorContent: sub?.constructorContent,
  });

  const preSubmitValidation = usePreSubmitValidation({
    serverAnalysis: sub?.preSubmitAnalysis ?? null,
    serverUpdatedAt: sub?.updatedAt,
    constructorContent: sub?.constructorContent,
    hasConstructorDraft: draftManuscriptSources.hasConstructorDraft,
    reviewPresentation,
    busy,
    hasManuscript:
      draftManuscriptSources.hasUploadedManuscript ||
      draftManuscriptSources.hasConstructorDraft,
    t,
    onBlocked: (errors) => {
      setSubmitFieldErrors(errors);
      scrollToFirstFieldError(errors);
    },
  });

  async function uploadFile(f: File, kind: string) {
    if (!sub) return;
    setBusy(true);
    setUploadingName(f.name);
    setValidationError(null);
    if (fileExceedsUploadLimit(f)) {
      toast.error(tv('fileTooLarge', { maxMb: MAX_UPLOAD_MB }), {
        id: 'submission-file-too-large',
      });
      setBusy(false);
      setUploadingName(null);
      return;
    }
    try {
      await apiUpload(`/submissions/${encodeURIComponent(sub.slug)}/files`, f, {
        kind,
      });
      toast.success(t('uploadSuccess'), { id: 'submission-upload-success' });
      clearSubmitFieldError(fileFieldKey(kind));
      invalidateDetail(slug);
    } catch (err) {
      showApiError(err, t('uploadFailed'), { id: 'submission-upload' });
    } finally {
      setBusy(false);
      setUploadingName(null);
    }
  }

  async function downloadSubmissionFile(f: FileRow) {
    if (!sub) return;
    setBusy(true);
    try {
      const blob = await apiBlob(
        `/submissions/${encodeURIComponent(sub.slug)}/files/${f.id}`,
      );
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = f.originalName;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      toast.error(t('downloadFailed'), { id: 'submission-download' });
    } finally {
      setBusy(false);
    }
  }

  function requestRemoveSubmissionFile(fileId: string) {
    if (
      !sub ||
      (sub.status !== 'draft' && sub.status !== 'revisions_requested')
    )
      return;
    setPendingRemoveFileId(fileId);
  }

  async function confirmRemoveSubmissionFile() {
    const fileId = pendingRemoveFileId;
    if (!fileId || !sub) return;
    setPendingRemoveFileId(null);
    setBusy(true);
    setValidationError(null);
    try {
      await apiJson(
        `/submissions/${encodeURIComponent(sub.slug)}/files/${fileId}`,
        {
          method: 'DELETE',
        },
      );
      toast.success(t('fileRemovedSuccess'), {
        id: 'submission-delete-file-success',
      });
      invalidateDetail(slug);
    } catch (err) {
      showApiError(err, t('deleteFailed'), { id: 'submission-delete-file' });
    } finally {
      setBusy(false);
    }
  }

  async function confirmClearConstructorDraft() {
    if (!sub) return;
    setClearConstructorOpen(false);
    setBusy(true);
    setValidationError(null);
    try {
      await patchSubmission.mutateAsync({ constructorContent: null });
      toast.success(t('constructorCleared'), {
        id: 'submission-constructor-clear-success',
      });
      invalidateDetail(slug);
    } catch (err) {
      showApiError(err, t('deleteFailed'), {
        id: 'submission-constructor-clear',
      });
    } finally {
      setBusy(false);
    }
  }

  async function submitForReview() {
    if (!sub) return;
    setBusy(true);
    setValidationError(null);
    setSubmitFieldErrors(new Set());
    try {
      const saved = await metadataFormRef.current?.save({ silent: true });
      if (saved === false) {
        return;
      }

      const enc = encodeURIComponent(sub.slug);
      const fresh = await apiJson<SubmissionDetail>(`/submissions/${enc}`);
      const cc = fresh.constructorContent as
        | ConstructorContent
        | null
        | undefined;
      const sources = detectManuscriptSources({
        files: fresh.files,
        constructorContent: cc,
      });
      const presentation =
        presentationWithoutHiddenConstructor(reviewPresentation);
      if (!presentationIsValid(presentation, sources)) {
        const presentationErrors = new Set<string>(['presentation']);
        setSubmitFieldErrors(presentationErrors);
        toast.error(tManuscript('presentationAtLeastOne'), {
          id: 'submission-presentation-required',
        });
        scrollToFirstFieldError(presentationErrors);
        return;
      }

      const readiness = collectSubmitReadinessErrors({
        submission: {
          articleType: fresh.articleType,
          titleAr: fresh.titleAr,
          abstract: fresh.abstract,
          abstractAr: fresh.abstractAr,
          keywords: fresh.keywords,
          keywordsAr: fresh.keywordsAr,
          contributors: fresh.contributors as
            | SubmitReadinessContributor[]
            | null,
          originalityConfirmed: fresh.originalityConfirmed,
          conflictOfInterestStatement: fresh.conflictOfInterestStatement,
          ethicalApprovalReference: fresh.ethicalApprovalReference,
          aiUsageStatement: fresh.aiUsageStatement,
        },
        files: fresh.files ?? [],
        presentation,
        manuscriptSources: sources,
        codeMessages,
      });
      if (readiness.errors.size > 0) {
        setSubmitFieldErrors(readiness.errors);
        if (readiness.message) {
          toast.error(readiness.message, {
            id: 'submission-submit-validation',
          });
        }
        scrollToFirstFieldError(readiness.errors);
        return;
      }

      const preSubmitState = await preSubmitValidation.assertReadyBeforeSubmit({
        analysis: fresh.preSubmitAnalysis ?? null,
        constructorContent: cc,
      });
      if (preSubmitState !== 'ready') {
        const validationErrors = new Set<string>([PRE_SUBMIT_VALIDATION_FIELD]);
        setSubmitFieldErrors(validationErrors);
        scrollToFirstFieldError(validationErrors);
        preSubmitValidation.toastForSubmitState(preSubmitState);
        return;
      }

      await submitSubmissionForReview(sub.slug, {
        presentUploadedManuscript: presentation.presentUploaded,
        presentConstructorManuscript: presentation.presentConstructor,
        constructorContent:
          presentation.presentConstructor && sources.hasConstructorDraft
            ? cc
            : null,
        authorResponseToReviewers:
          sub.status === 'revisions_requested'
            ? authorResponseToReviewers
            : undefined,
      });
      toast.success(t('submitSuccess'), { id: 'submission-submit-success' });
      setSubmitFieldErrors(new Set());
      setAuthorResponseToReviewers('');
      void invalidateSubmissionsList();
      invalidateDetail(slug);
    } catch (err) {
      if (
        CONSTRUCTOR_ENTRY_POINTS_ENABLED &&
        err instanceof ApiError &&
        err.code === 'CONSTRUCTOR_VALIDATION_FAILED' &&
        Array.isArray(err.details?.errors)
      ) {
        stashConstructorSubmitErrors(
          err.details.errors as ConstructorValidationError[],
        );
        router.push(`/submissions/${encodeURIComponent(sub.slug)}/compose`);
        return;
      }
      if (err instanceof ApiError && err.code === 'DOCX_FORMAT_VIOLATIONS') {
        const violationCount = Array.isArray(err.details?.violations)
          ? (err.details.violations as unknown[]).length
          : 1;
        // The server re-checked the attached file; show what it found.
        invalidateDetail(slug);
        const manuscriptFieldErrors = new Set([fileFieldKey('manuscript')]);
        setSubmitFieldErrors(manuscriptFieldErrors);
        scrollToFirstFieldError(manuscriptFieldErrors);
        toast.error(
          t('docxViolationsSubmitBlocked', { count: violationCount }),
          {
            id: 'submission-docx-violations',
          },
        );
        return;
      }
      if (
        err instanceof ApiError &&
        err.code &&
        ((SUBMISSION_API_ERROR_CODES as readonly string[]).includes(err.code) ||
          (PRE_SUBMIT_API_ERROR_CODES as readonly string[]).includes(err.code))
      ) {
        const fileKinds = new Set(
          (sub.files ?? []).map((f) => f.kind).filter(Boolean) as string[],
        );
        const apiErrors = apiCodeToFieldErrors(err.code, {
          presentation:
            presentationWithoutHiddenConstructor(reviewPresentation),
          fileKinds,
          contributors:
            (sub.contributors as SubmitReadinessContributor[]) ?? [],
        });
        setSubmitFieldErrors(apiErrors);
        scrollToFirstFieldError(apiErrors);
        showApiError(err, t('submitFailed'), { id: 'submission-submit' });
        return;
      }
      showApiError(err, t('submitFailed'), { id: 'submission-submit' });
    } finally {
      setBusy(false);
    }
  }

  async function assignReviewer() {
    if (!sub || !isActiveRound) return;
    const parsed = safeParseResult(assignReviewerSchema, {
      reviewerId: reviewerPick.trim(),
    });
    if (!parsed.ok) {
      setValidationError(
        joinValidationBulletList(formatZodIssues(tv, parsed.error.issues)),
      );
      return;
    }
    setBusy(true);
    setValidationError(null);
    try {
      const body: Record<string, string | number> = {
        ...parsed.data,
        expectedRound: selectedRound,
      };
      if (assignResponseDue) body.responseDueAt = assignResponseDue;
      if (assignReviewDue) body.reviewDueAt = assignReviewDue;
      if (assignEditorInstructions.trim())
        body.editorInstructions = assignEditorInstructions.trim();
      await apiJson(
        `/submissions/${encodeURIComponent(sub.slug)}/assignments`,
        {
          method: 'POST',
          headers: { 'X-Folio-Locale': locale },
          body: JSON.stringify(body),
        },
      );
      toast.success(t('assignSuccess'), { id: 'submission-assign-success' });
      setReviewerPick('');
      setAssignResponseDue('');
      setAssignReviewDue('');
      setAssignEditorInstructions('');
      invalidateDetail(slug);
      void invalidateReviewerDirectory(slug);
    } catch (err) {
      // A refused invitation (unavailable, at capacity) means the directory
      // the editor chose from was stale; refresh it so the card says why.
      void invalidateReviewerDirectory(slug);
      if (err instanceof ApiError && err.code === 'REVIEW_ROUND_CONFLICT') {
        invalidateDetail(slug);
        toast.error(tRound('stale'), { id: 'submission-assign' });
        return;
      }
      showApiError(err, t('assignFailed'), { id: 'submission-assign' });
    } finally {
      setBusy(false);
    }
  }

  async function retractSubmission() {
    if (!sub) return;
    setBusy(true);
    try {
      await apiJson(`/submissions/${encodeURIComponent(sub.slug)}/retract`, {
        method: 'POST',
      });
      toast.success(t('retracted'));
      invalidateDetail(slug);
    } catch (err) {
      showApiError(err, t('retractFailed'), { id: 'retract' });
    } finally {
      setBusy(false);
    }
  }

  async function updateStatus(expectedRound: number) {
    if (
      !sub ||
      !isActiveRound ||
      expectedRound !== activeRound ||
      statusPick === sub.status
    )
      return;
    const body: {
      status: string;
      expectedRound: number;
      expectedStatus: string;
      messageForAuthor?: string;
      revisionSeverity?: RevisionSeverity;
      releaseReviewFileIds?: string[];
      releaseReviewIds?: string[];
    } = { status: statusPick, expectedRound, expectedStatus: sub.status };
    const trimmedMessage = messageForAuthor.trim();
    if (isEditorDecisionStatus(statusPick) && trimmedMessage) {
      body.messageForAuthor = trimmedMessage;
    }
    if (statusPick === 'revisions_requested' && revisionSeverity) {
      body.revisionSeverity = revisionSeverity;
    }
    if (isEditorDecisionStatus(statusPick) && releaseFileIds.length > 0) {
      body.releaseReviewFileIds = releaseFileIds;
    }
    if (isEditorDecisionStatus(statusPick) && releaseReviewIds.length > 0) {
      body.releaseReviewIds = releaseReviewIds;
    }
    const parsed = safeParseResult(updateSubmissionStatusSchema, body);
    if (!parsed.ok) {
      setValidationError(
        joinValidationBulletList(formatZodIssues(tv, parsed.error.issues)),
      );
      return;
    }
    setBusy(true);
    setValidationError(null);
    try {
      await apiJson(`/submissions/${encodeURIComponent(sub.slug)}/status`, {
        method: 'PATCH',
        headers: { 'X-Folio-Locale': locale },
        body: JSON.stringify(parsed.data),
      });
      toast.success(t('statusUpdated'));
      setMessageForAuthor('');
      setRevisionSeverity('');
      setReleaseFileIds([]);
      setReleaseReviewIds([]);
      if (statusPick === 'revisions_requested')
        selectReviewRound(expectedRound + 1);
      invalidateDetail(slug);
    } catch (err) {
      if (
        err instanceof ApiError &&
        (err.code === 'REVIEW_ROUND_CONFLICT' ||
          err.code === 'SUBMISSION_STATUS_CONFLICT')
      ) {
        invalidateDetail(slug);
        toast.error(tRound('stale'), { id: 'submission-status' });
        return;
      }
      if (err instanceof ApiError && err.code === 'REVIEW_PACKAGE_INCOMPLETE') {
        toast.error(t('reviewPackageIncomplete'), { id: 'submission-status' });
        return;
      }
      if (
        err instanceof ApiError &&
        err.code === 'INVALID_REVIEW_RELEASE_SELECTION'
      ) {
        setReleaseReviewIds([]);
        invalidateDetail(slug);
        toast.error(t('releaseReviewsSelectionInvalid'), {
          id: 'submission-status',
        });
        return;
      }
      if (err instanceof ApiError) {
        const transition = parseInvalidStatusTransition(err);
        if (transition) {
          toast.error(
            t('invalidStatusTransition', {
              from: submissionStatusLabel(transition.from, tSub),
              to: submissionStatusLabel(transition.to, tSub),
            }),
            { id: 'submission-status' },
          );
          return;
        }
      }
      showApiError(err, t('statusFailed'), { id: 'submission-status' });
    } finally {
      setBusy(false);
    }
  }

  async function patchReminderSendAt(
    assignmentSlug: string,
    reminderId: string,
  ) {
    if (!sub) return;
    const reminder = Object.values(assignmentReminders)
      .flat()
      .find((row) => row.id === reminderId);
    const raw = reminder
      ? reminderRescheduleInputValue(
          reminderRescheduleAt,
          reminderId,
          reminder.sendAt,
        ).trim()
      : reminderRescheduleAt[reminderId]?.trim();
    const toastId = `submission-reminder-patch-${reminderId}`;
    if (!raw) {
      toast.error(t('reminderRescheduleRequired'), { id: toastId });
      return;
    }
    const d = new Date(raw);
    if (Number.isNaN(d.getTime())) {
      toast.error(t('reminderRescheduleRequired'), { id: toastId });
      return;
    }
    if (d.getTime() <= Date.now() + REMINDER_MIN_LEAD_MS) {
      toast.error(t('reminderSendAtTooSoon'), { id: toastId });
      return;
    }
    setBusy(true);
    setValidationError(null);
    try {
      const enc = encodeURIComponent(sub.slug);
      await apiJson(
        `/submissions/${enc}/assignments/${encodeURIComponent(assignmentSlug)}/reminders/${reminderId}`,
        {
          method: 'PATCH',
          body: JSON.stringify({ sendAt: d.toISOString() }),
        },
      );
      toast.success(t('reminderRescheduled'));
      setReminderRescheduleAt((prev) => {
        const next = { ...prev };
        delete next[reminderId];
        return next;
      });
      invalidateDetail(slug);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'REMINDER_SEND_AT_TOO_SOON') {
        toast.error(t('reminderSendAtTooSoon'), { id: toastId });
        return;
      }
      if (err instanceof ApiError && err.code === 'EMAIL_DB_FORBIDDEN') {
        toast.error(err.message, { id: toastId });
        return;
      }
      showApiError(err, t('reminderRescheduleFailed'), { id: toastId });
    } finally {
      setBusy(false);
    }
  }

  async function cancelReminderRow(assignmentSlug: string, reminderId: string) {
    if (!sub) return;
    setBusy(true);
    setValidationError(null);
    const toastId = `submission-reminder-cancel-${reminderId}`;
    try {
      const enc = encodeURIComponent(sub.slug);
      await apiJson(
        `/submissions/${enc}/assignments/${encodeURIComponent(assignmentSlug)}/reminders/${reminderId}/cancel`,
        { method: 'POST' },
      );
      toast.success(t('reminderCancelled'));
      invalidateDetail(slug);
    } catch (err) {
      showApiError(err, t('reminderCancelFailed'), { id: toastId });
    } finally {
      setBusy(false);
    }
  }

  async function patchReviewMethod(nextMethod: string) {
    if (!sub) return;
    setBusy(true);
    setValidationError(null);
    try {
      await apiJson(
        `/submissions/${encodeURIComponent(sub.slug)}/review-method`,
        {
          method: 'PATCH',
          body: JSON.stringify({ reviewMethod: nextMethod }),
        },
      );
      toast.success(t('reviewMethodUpdated'), {
        id: 'submission-review-method',
      });
      invalidateDetail(slug);
    } catch (err) {
      showApiError(err, t('reviewMethodFailed'), {
        id: 'submission-review-method',
      });
    } finally {
      setBusy(false);
    }
  }

  async function patchFileReviewStage(f: FileRow) {
    if (!sub) return;
    if (!submissionAllowsReviewConfiguration(sub.status)) return;
    const next = f.fileStage === 'review' ? 'submission' : 'review';
    setBusy(true);
    setValidationError(null);
    try {
      await apiJson(
        `/submissions/${encodeURIComponent(sub.slug)}/files/${f.id}/stage`,
        {
          method: 'PATCH',
          body: JSON.stringify({ fileStage: next }),
        },
      );
      toast.success(t('fileStageUpdated'), { id: 'submission-file-stage' });
      invalidateDetail(slug);
    } catch (err) {
      showApiError(err, t('fileStageFailed'), { id: 'submission-file-stage' });
    } finally {
      setBusy(false);
    }
  }

  if (loadError && !detail) {
    return (
      <ApiErrorState
        message={loadError}
        error={detailQuery.error}
        hint={
          detailQuery.error &&
          getApiErrorKind(detailQuery.error) === 'rateLimit'
            ? tApi('rateLimitHint')
            : undefined
        }
        onRetry={() => void detailQuery.refetch()}
        retryLabel={tApi('retry')}
        backHref="/submissions"
        backLabel={tSub('title')}
      />
    );
  }

  if (detailQuery.isPending || !sub || !me) {
    return <SubmissionDetailSkeleton />;
  }

  const isAuthor =
    sub.authorId != null && sub.authorId !== '' && sub.authorId === me.id;
  const canManageOwn = canManageOwnSubmissions(me.permissions);
  const isEditorView = detail!.isEditorView;
  const canRecordDecision = sub.viewerCanRecordDecision === true;
  const showCorpusSimilarity =
    !isAuthor && (isEditorView || sub.status !== 'draft');
  const canConfigureReview =
    isEditorView &&
    (me.permissions.includes(PERMISSION_SLUGS.SUBMISSION_CHANGE_STATUS) ||
      me.permissions.includes(PERMISSION_SLUGS.SUBMISSION_ASSIGN_REVIEWER));
  const canConfigureReviewForStatus = submissionAllowsReviewConfiguration(
    sub.status,
  );
  const showReviewConfiguration =
    canConfigureReview && canConfigureReviewForStatus;
  const allowReviewPackageEdits =
    showReviewConfiguration &&
    isActiveRound &&
    !reviewRoundFiles.some((file) => file.round === activeRound);
  const showFileWorkflowStage = allowReviewPackageEdits;
  const isPublishedSubmission = sub.status === 'published';
  const canAssignReviewer =
    isActiveRound &&
    isEditorView &&
    me.permissions.includes(PERMISSION_SLUGS.SUBMISSION_ASSIGN_REVIEWER) &&
    canConfigureReviewForStatus;
  const canEditManuscript =
    canManageOwn &&
    isAuthor &&
    (sub.status === 'draft' ||
      sub.status === 'revisions_requested' ||
      sub.status === 'copyediting');
  const canRemoveFiles =
    canManageOwn &&
    isAuthor &&
    (sub.status === 'draft' || sub.status === 'revisions_requested');
  const showMetadataForm =
    canManageOwn &&
    isAuthor &&
    !isEditorView &&
    (sub.status === 'draft' || sub.status === 'revisions_requested');
  const showMetadataReadonly = isEditorView || (isAuthor && !showMetadataForm);
  const showAbstractSection = !showMetadataForm;

  const metadataFormInitial = {
    journalId: sub.journalId ?? '',
    sectionId: sub.sectionId ?? '',
    title: sub.title,
    titleAr: sub.titleAr ?? '',
    abstract: sub.abstract,
    abstractAr: sub.abstractAr ?? '',
    articleType: sub.articleType ?? null,
    keywords: sub.keywords ?? null,
    keywordsAr: sub.keywordsAr ?? null,
    contributors: (sub.contributors as ContributorRow[] | null) ?? null,
    fundingStatement: sub.fundingStatement ?? null,
    conflictOfInterestStatement: sub.conflictOfInterestStatement ?? null,
    ethicalApprovalReference: sub.ethicalApprovalReference ?? null,
    originalityConfirmed: sub.originalityConfirmed === true,
    aiUsageStatement: sub.aiUsageStatement ?? null,
  };
  const metadataDisplayInitial: MetadataDisplayInitial = {
    articleType: metadataFormInitial.articleType,
    keywords: metadataFormInitial.keywords,
    keywordsAr: metadataFormInitial.keywordsAr,
    contributors: metadataFormInitial.contributors,
    fundingStatement: metadataFormInitial.fundingStatement,
    conflictOfInterestStatement:
      metadataFormInitial.conflictOfInterestStatement,
    ethicalApprovalReference: metadataFormInitial.ethicalApprovalReference,
    originalityConfirmed: metadataFormInitial.originalityConfirmed,
    aiUsageStatement: metadataFormInitial.aiUsageStatement,
  };
  const files = sub.files ?? [];
  const authorFiles = files.filter((f) => f.kind !== 'review_response');
  const workingReviewPackage =
    isActiveRound && canConfigureReviewForStatus && roundFiles.length === 0;
  const visibleRoundFiles = workingReviewPackage
    ? authorFiles.filter((file) => file.fileStage === 'review')
    : roundFiles;
  // Rows stored before severities existed have none; the report treats those as blocking.
  const docxViolations = sub.docxManuscriptViolations ?? [];
  /** Editors see who wrote each review file; the author sees `displayName`. */
  const reviewerLabelForFile = (f: SubmissionFileRow): string => {
    const row = editorAssignmentRows.find((a) => a.id === f.reviewAssignmentId);
    const name =
      row?.reviewer?.displayName?.trim() || row?.reviewer?.email?.trim();
    return name || f.displayName || t('reviewerFeedbackFileFallback');
  };
  const constructorContent = sub.constructorContent as
    | ConstructorContent
    | null
    | undefined;
  const { hasUploadedManuscript, hasConstructorDraft } =
    detectManuscriptSources({ files, constructorContent });
  const constructorManuscriptFiles = files.filter(
    (f) => f.kind === 'manuscript_constructor',
  );
  const attachedConstructorFile = constructorManuscriptFiles[0];
  const canEditConstructor =
    canManageOwn &&
    isAuthor &&
    (sub.status === 'draft' || sub.status === 'revisions_requested');
  const constructorDisplayName = hasConstructorDraft
    ? (attachedConstructorFile?.originalName ??
      resolveConstructorDocxFileName(constructorContent))
    : '';
  const constructorStatusHint = hasConstructorDraft
    ? attachedConstructorFile
      ? ('attached' as const)
      : ('pending' as const)
    : undefined;
  const composeHref = `/submissions/${encodeURIComponent(sub.slug)}/compose`;
  const editableFileKinds = fileKindsForSubmissionDetail();
  const showReadonlyFiles = !canEditManuscript && authorFiles.length > 0;

  const {
    preSubmitAnalysis,
    setPreSubmitAnalysis,
    validatingManuscript,
    setValidatingManuscript,
    preSubmitState,
    submitDisabled,
    submitButtonLabel,
    handleSubmitClick,
  } = preSubmitValidation;
  const effectiveSubmitButtonLabel =
    sub.status === 'revisions_requested' &&
    (preSubmitState === 'ready' || preSubmitState === 'not_required')
      ? t('resubmitBannerCta')
      : submitButtonLabel;

  const mainShellCls = isEditorView
    ? submissionQueueShellCls
    : PAGE_SHELL_NARROW;
  const cardRounded = isEditorView ? 'rounded-xl' : 'rounded-lg';
  const contentPad = isEditorView ? 'p-6 sm:p-8' : 'p-6';

  const statuses = editorStatusOptions(sub.status);
  const awaitingRevision = sub.status === 'revisions_requested';
  const roundStatus = (round: number) => {
    const decision = roundHistory.get(round)?.decision;
    if (decision) {
      return decision.kind === 'revisions_requested' &&
        decision.revisionSeverity
        ? tRound(
            decision.revisionSeverity === 'major'
              ? 'majorRequested'
              : 'minorRequested',
          )
        : submissionStatusLabel(decision.kind, tSub);
    }
    if (round !== activeRound) return tRound('previous');
    if (awaitingRevision) return tRound('awaitingRevision');
    if (sub.status === 'under_review')
      return submissionStatusLabel(sub.status, tSub);
    if (sub.status === 'submitted') return tRound('ready');
    return tRound('closed');
  };
  const formatRoundDate = (date: string) =>
    new Date(date).toLocaleString(locale, {
      dateStyle: 'medium',
      timeStyle: 'short',
    });
  const assignmentReportIds = new Set(editorAssignmentRows.map(({ id }) => id));
  const renderRoundReport = (
    r: SubmissionDetailPayload['editorReviews'][number],
  ) => {
    const name =
      r.assignment?.reviewer?.displayName?.trim() ||
      r.assignment?.reviewer?.email?.trim();
    const reviewerLine = name
      ? t('reviewFrom', { name })
      : t('reviewReviewerUnknown');
    const submitted = new Date(r.submittedAt).toLocaleString(locale, {
      dateStyle: 'medium',
      timeStyle: 'short',
    });
    return (
      <div className="rounded-xl border border-ink/10 dark:border-white/10 bg-paper/50 p-4 sm:p-5">
        <p className="text-xs font-semibold uppercase tracking-wider text-ink/40">
          {reviewerLine}
        </p>
        <p className="mt-1 text-xs text-ink/50">
          {t('reviewSubmitted')}: {submitted}
        </p>
        <p className="mt-4 text-sm font-bold text-ink">
          {t('reviewRecommendation')}:{' '}
          <span className="text-accent">
            {recommendationLabel(r.recommendation, tCommon)}
          </span>
        </p>
        <div className="mt-4">
          <h3 className="text-xs font-bold uppercase tracking-wider text-ink/40">
            {t('reviewForAuthor')}
          </h3>
          <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-ink/80 font-sans">
            {r.commentsForAuthor}
          </p>
          {r.releasedToAuthorAt && (
            <p className="mt-2 text-xs text-ink/60">
              {t('reviewCommentsShared')}
            </p>
          )}
        </div>
        <div className="mt-4 border-t border-ink/10 dark:border-white/10 pt-4">
          <h3 className="text-xs font-bold uppercase tracking-wider text-ink/40">
            {t('reviewForEditorOnly')}
          </h3>
          <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-ink/80 font-sans">
            {r.commentsToEditorOnly?.trim()
              ? r.commentsToEditorOnly
              : t('reviewNoEditorComments')}
          </p>
        </div>
      </div>
    );
  };
  function renderRoundAttachments(attachments: FileRow[]) {
    if (attachments.length === 0) return null;
    return (
      <ul className="divide-y divide-ink/10">
        {attachments.map((file) => (
          <SubmissionFileRow
            key={file.id}
            f={file}
            showRemove={false}
            busy={busy}
            t={t}
            tWf={tWf}
            onDownload={(row) => void downloadSubmissionFile(row)}
          />
        ))}
      </ul>
    );
  }

  const isAr = locale === 'ar';
  const journalOpt = journalOptions?.find((j) => j.id === sub.journalId);
  const journalLabel = journalOpt
    ? isAr
      ? journalOpt.titleAr || journalOpt.titleEn
      : journalOpt.titleEn || journalOpt.titleAr
    : null;
  const sectionLabel = sub.section
    ? isAr
      ? sub.section.nameAr || sub.section.nameEn
      : sub.section.nameEn || sub.section.nameAr
    : null;

  const statusLabel =
    sub.status === 'copyediting' && sub.productionStartedAt
      ? t('workflowProduction')
      : submissionStatusLabel(sub.status, tSub);
  const tWfAny = tWf as unknown as (k: string) => string;

  // Checklist Calculations
  const hasTitle = sub.title?.trim().length > 0;
  const hasAbstract = sub.abstract?.trim().length > 0;
  const hasManuscript = hasUploadedManuscript || hasConstructorDraft;

  let completedSteps = 0;
  const totalSteps = 3;
  if (hasTitle && hasAbstract) completedSteps++;
  if (sub.titleAr?.trim() && sub.abstractAr?.trim()) completedSteps++;
  if (hasManuscript) completedSteps++;

  const progressPercent = Math.round((completedSteps / totalSteps) * 100);
  const today = new Date();
  const responseDueDate = fromIsoDay(assignResponseDue);
  const reviewDueDate = fromIsoDay(assignReviewDue);
  const earliestReviewDate =
    responseDueDate && assignResponseDue > toIsoDay(today)
      ? responseDueDate
      : today;

  return (
    <main className={mainShellCls}>
      <ConfirmDialog
        open={retractConfirmOpen}
        onOpenChange={(open) => {
          if (!open) setRetractConfirmOpen(false);
        }}
        title={t('retractButton')}
        description={t('retractConfirm')}
        cancelLabel={tManuscript('cancel')}
        confirmLabel={t('retractButton')}
        onConfirm={() => void retractSubmission()}
        confirmDisabled={busy}
      />
      <ConfirmDialog
        open={pendingRemoveFileId != null}
        onOpenChange={(open) => {
          if (!open) setPendingRemoveFileId(null);
        }}
        title={t('removeFile')}
        description={t('removeFileConfirm')}
        cancelLabel={tManuscript('cancel')}
        confirmLabel={t('removeFile')}
        onConfirm={() => void confirmRemoveSubmissionFile()}
        confirmDisabled={busy}
      />
      <ConfirmDialog
        open={clearConstructorOpen}
        onOpenChange={setClearConstructorOpen}
        title={tManuscript('clearConstructorTitle')}
        description={tManuscript('clearConstructorDescription')}
        cancelLabel={tManuscript('cancel')}
        confirmLabel={tManuscript('clearConstructorConfirm')}
        onConfirm={() => void confirmClearConstructorDraft()}
        confirmDisabled={busy}
      />

      <ConfirmDialog
        open={
          decisionConfirmationRound === selectedRound &&
          isActiveRound &&
          canConfigureReviewForStatus &&
          isEditorDecisionStatus(statusPick)
        }
        onOpenChange={(open) => {
          if (!open) setDecisionConfirmationRound(null);
        }}
        title={tRound('confirmTitle', { round: selectedRound + 1 })}
        description={tRound('confirmDescription', {
          decision: submissionStatusLabel(statusPick, tSub),
        })}
        cancelLabel={tManuscript('cancel')}
        confirmLabel={tRound('recordDecision')}
        onConfirm={() => {
          if (decisionConfirmationRound !== null)
            void updateStatus(decisionConfirmationRound);
        }}
        confirmDisabled={busy}
      />

      {/* Premium Glassmorphic Workspace Hero Header */}
      {isAuthor && (
        <div className="mb-2">
          <GuideLink
            article={
              sub.status === 'revisions_requested'
                ? 'revise-manuscript'
                : sub.status === 'copyediting'
                  ? 'author-copyediting'
                  : sub.status === 'draft'
                    ? 'submit-manuscript'
                    : 'track-manuscript'
            }
          />
        </div>
      )}
      <header className="relative overflow-hidden rounded-2xl border border-ink/10 dark:border-white/10 bg-surface/60 dark:bg-white/5 backdrop-blur-md p-6 sm:p-8 shadow-xs hover:border-accent/15 transition-all duration-300">
        <div className="absolute -right-20 -top-20 size-48 rounded-full bg-accent/5 blur-3xl" />
        <div className="absolute -left-20 -bottom-20 size-48 rounded-full bg-accent-2/5 blur-3xl" />

        {isEditorView ? (
          <nav className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-medium text-ink/60">
            <Link
              href="/submissions"
              className="text-accent hover:text-accent/80 transition-colors"
            >
              {t('back')}
            </Link>
            <span className="text-ink/20" aria-hidden>
              ·
            </span>
            <Link
              href="/editor"
              className="hover:text-accent transition-colors"
            >
              {t('backToEditorQueue')}
            </Link>
          </nav>
        ) : (
          <nav className="text-xs font-medium">
            <Link
              href="/submissions"
              className="text-accent hover:text-accent/80 transition-colors"
            >
              {t('back')}
            </Link>
          </nav>
        )}

        {validationError && (
          <div
            role="alert"
            className="mt-4 flex items-start gap-3 rounded-xl border border-red-200 bg-red-50/80 dark:bg-red-950/20 dark:border-red-900/30 px-4 py-3 text-sm text-red-800 dark:text-red-400 animate-fade-in"
          >
            <p className="min-w-0 flex-1 pt-0.5">{validationError}</p>
            <button
              type="button"
              onClick={() => setValidationError(null)}
              className="shrink-0 rounded-lg p-1 text-lg leading-none text-red-800 dark:text-red-400 hover:bg-red-100 dark:hover:bg-red-950/40 transition-colors"
              aria-label={t('dismissError')}
            >
              ×
            </button>
          </div>
        )}

        <div className="mt-6 flex flex-col md:flex-row md:items-start justify-between gap-4">
          <div className="min-w-0 flex-1 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              {/* "Other" carries no information, so it is hidden rather than shown as a vague chip. */}
              {sub.articleType && sub.articleType !== 'other' ? (
                <span className="inline-flex items-center rounded-md border border-accent/30 bg-accent/10 px-2.5 py-1 text-xs font-semibold text-accent">
                  {tWfAny(`articleType_${sub.articleType}`)}
                </span>
              ) : null}
              <span
                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full border text-sm font-semibold ${
                  sub.status === 'draft'
                    ? 'border-amber-500/30 bg-amber-100 text-amber-900 dark:bg-amber-900/30 dark:text-amber-200'
                    : sub.status === 'submitted'
                      ? 'border-indigo-500/30 bg-indigo-100 text-indigo-900 dark:bg-indigo-900/30 dark:text-indigo-200'
                      : sub.status === 'under_review'
                        ? 'border-blue-500/30 bg-blue-100 text-blue-900 dark:bg-blue-900/30 dark:text-blue-200'
                        : sub.status === 'accepted' ||
                            sub.status === 'published'
                          ? 'border-emerald-500/30 bg-emerald-100 text-emerald-900 dark:bg-emerald-900/30 dark:text-emerald-200'
                          : 'border-ink/15 bg-ink/5 text-ink/80 dark:bg-white/10 dark:text-white/80'
                }`}
              >
                {(sub.status === 'draft' ||
                  sub.status === 'submitted' ||
                  sub.status === 'under_review') && (
                  <span
                    aria-hidden
                    className={`size-2 rounded-full ${
                      sub.status === 'draft'
                        ? 'bg-amber-500'
                        : sub.status === 'submitted'
                          ? 'bg-indigo-500'
                          : 'bg-blue-500'
                    } ${sub.status === 'submitted' ? '' : 'animate-pulse'}`}
                  />
                )}
                {statusLabel}
              </span>
            </div>

            <dl className="flex flex-wrap gap-x-6 gap-y-2 rounded-lg border border-accent/15 bg-accent/5 px-4 py-2.5 text-sm">
              <div className="flex items-baseline gap-2">
                <dt className="text-xs font-medium text-ink/60">
                  {t('journalLabel')}
                </dt>
                <dd className="font-semibold text-ink">
                  {journalLabel ?? '—'}
                </dd>
              </div>
              <div className="flex items-baseline gap-2">
                <dt className="text-xs font-medium text-ink/60">
                  {t('sectionLabel')}
                </dt>
                <dd className="font-semibold text-ink">
                  {sectionLabel ?? '—'}
                </dd>
              </div>
            </dl>

            <h1 className="font-serif text-2xl sm:text-3xl font-bold tracking-tight text-ink leading-snug">
              {sub.title}
            </h1>
            {sub.titleAr?.trim() ? (
              <p
                dir="rtl"
                className="font-serif text-xl sm:text-2xl font-semibold leading-snug text-ink/90 pt-1 border-t border-ink/[0.04] dark:border-white/[0.04]"
              >
                {sub.titleAr}
              </p>
            ) : null}

            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-2 text-xs text-ink/50 dark:text-white/40">
              <span>
                {t('lastUpdated')}{' '}
                <span className="font-medium text-ink/70 dark:text-white/60">
                  {new Date(sub.updatedAt).toLocaleDateString(locale, {
                    dateStyle: 'medium',
                  })}
                </span>
              </span>
              <span className="hidden sm:inline" aria-hidden>
                •
              </span>
              <span>
                {t('submissionId')}{' '}
                <span className="font-mono bg-ink/5 dark:bg-white/5 px-1.5 py-0.5 rounded">
                  {sub.slug}
                </span>
              </span>
            </div>
          </div>
        </div>

        {sub.reviewMethod === 'double_anonymous' ? (
          <div className="mt-4 flex items-start gap-3 rounded-xl border border-amber-200/40 bg-amber-500/[0.04] px-4 py-3 text-xs text-amber-800 dark:text-amber-400">
            <TriangleAlert
              className="size-5 shrink-0 text-amber-500 mt-0.5"
              strokeWidth={2}
              aria-hidden
            />
            <p className="leading-relaxed">{t('doubleBlindAuthorNotice')}</p>
          </div>
        ) : null}
      </header>

      {/* Dual Column Layout Grid */}
      <div className="mt-8 grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left Column (Main Workspace) */}
        <div className="lg:col-span-8 space-y-6">
          {showMetadataReadonly && (
            <section
              className={`${cardRounded} border border-ink/10 dark:border-white/10 bg-surface shadow-xs ${contentPad} hover:border-accent/15 transition-colors duration-300`}
            >
              <h2 className="font-serif text-lg font-semibold text-ink">
                {tWf('metadataReadonlyTitle')}
              </h2>
              <p className="mt-1 text-xs text-ink/65">
                {tWf('metadataReadonlyHint')}
              </p>
              <div className="mt-4">
                <SubmissionMetadataDisplay
                  key={sub.updatedAt}
                  initial={metadataDisplayInitial}
                />
              </div>
            </section>
          )}

          {showMetadataForm && (
            <section
              className={`${cardRounded} border border-ink/10 dark:border-white/10 bg-surface shadow-xs ${contentPad}`}
            >
              <h2 className="font-serif text-lg font-semibold text-ink">
                {tWf('metadataEditTitle')}
              </h2>
              <p className="mt-1 text-xs text-ink/65">
                {tWf('metadataEditHint')}
              </p>
              <div className="mt-6">
                <SubmissionMetadataForm
                  ref={metadataFormRef}
                  key={sub.updatedAt}
                  slug={sub.slug}
                  canEdit
                  lockJournalSection={sub.status !== 'draft'}
                  initial={metadataFormInitial}
                  fieldErrors={submitFieldErrors}
                  clearFieldError={clearSubmitFieldError}
                  onFieldErrorsChange={setSubmitFieldErrors}
                  onSaved={() => invalidateDetail(slug)}
                  onError={(msg) => {
                    if (msg.trim())
                      toast.error(msg, { id: 'submission-metadata-form' });
                  }}
                />
              </div>
            </section>
          )}

          {showAbstractSection && (
            <section
              className={`${cardRounded} border border-ink/10 dark:border-white/10 bg-surface shadow-xs ${contentPad} hover:border-accent/15 transition-colors duration-300`}
            >
              <h2 className="font-serif text-lg font-semibold text-ink">
                {t('abstractsSection')}
              </h2>
              <div className="mt-4 space-y-6">
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-wider text-ink/40">
                    {tWf('abstractLabelEn')}
                  </h3>
                  <p
                    dir="ltr"
                    className="mt-2 whitespace-pre-wrap text-sm text-ink/80 leading-relaxed font-sans"
                  >
                    {sub.abstract}
                  </p>
                </div>
                {sub.abstractAr?.trim() ? (
                  <div className="border-t border-ink/[0.05] dark:border-white/[0.05] pt-4 mt-4">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-ink/40">
                      {tWf('abstractLabelAr')}
                    </h3>
                    <p
                      dir="rtl"
                      className="mt-2 whitespace-pre-wrap text-base text-ink/80 leading-relaxed font-serif"
                    >
                      {sub.abstractAr}
                    </p>
                  </div>
                ) : null}
              </div>
            </section>
          )}

          {canEditManuscript && (
            <section
              className={`space-y-6 ${cardRounded} border border-ink/10 dark:border-white/10 bg-surface shadow-xs ${contentPad}`}
            >
              <div>
                <h2 className="font-serif text-lg font-semibold text-ink">
                  {t('manuscript')}
                </h2>
                <p className="mt-1 text-xs text-ink/75">
                  {t('uploadSubtitle')}
                </p>
                {CONSTRUCTOR_ENTRY_POINTS_ENABLED && canEditConstructor ? (
                  <p className="mt-2 text-xs text-ink/60">
                    {tManuscript('dualPathHint')}
                  </p>
                ) : null}
              </div>

              {CONSTRUCTOR_ENTRY_POINTS_ENABLED && canEditConstructor && (
                <div className="flex flex-wrap items-center gap-3">
                  <Link
                    href={composeHref}
                    data-testid="open-constructor"
                    className="inline-flex items-center justify-center rounded-xl border border-accent bg-accent/8 px-4 py-2 text-sm font-semibold text-accent shadow-2xs hover:bg-accent/15 select-none active:scale-[0.98] transition-all duration-200"
                  >
                    {tManuscript('openConstructor')}
                  </Link>
                </div>
              )}

              <div id="revise-manuscript" className="scroll-mt-24 space-y-5">
                {editableFileKinds.map(({ kind, required }) => (
                  <div
                    key={kind}
                    data-field-error={fileFieldKey(kind)}
                    className={fileRowCls(
                      hasFieldError(submitFieldErrors, fileFieldKey(kind)),
                      'rounded-xl bg-paper/40 px-4 py-3',
                    )}
                  >
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <span className="text-sm font-semibold text-ink">
                        {tWfAny(`fileKind_${kind}`)}
                        {required ? (
                          <span className="ms-1.5 text-[10px] font-bold text-red-700 bg-red-50 dark:bg-red-950/20 px-1.5 py-0.5 rounded uppercase tracking-wider">
                            {tWf('requiredBadge')}
                          </span>
                        ) : (
                          <span className="ms-1.5 text-[10px] font-semibold text-ink/50 bg-ink/5 dark:bg-white/5 px-1.5 py-0.5 rounded uppercase tracking-wider">
                            {tWf('optionalBadge')}
                          </span>
                        )}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-ink/55 leading-relaxed">
                      {tWfAny(`fileKindHint_${kind}`)}
                    </p>
                    {kind === 'manuscript' && hasConstructorDraft ? (
                      <div className="mt-3">
                        <ConstructorManuscriptRow
                          displayName={constructorDisplayName}
                          editHref={composeHref}
                          statusHint={constructorStatusHint}
                          disabled={busy}
                          onRemove={
                            canEditConstructor
                              ? () => setClearConstructorOpen(true)
                              : undefined
                          }
                        />
                      </div>
                    ) : null}
                    <FileDropZone
                      inputId={`${fileInputId}-${kind}`}
                      accept={
                        kind === 'figure' || kind === 'table'
                          ? ACCEPT_FIGURE
                          : kind === 'supplementary'
                            ? ACCEPT_SUPPLEMENTARY
                            : ACCEPT_MANUSCRIPT
                      }
                      disabled={busy}
                      uploading={!!uploadingName}
                      onFile={(file) => void uploadFile(file, kind)}
                      ariaLabel={t('chooseFile')}
                      className="mt-3 border-0 p-0"
                    >
                      <div className="flex flex-wrap items-center gap-3 py-1">
                        <label
                          htmlFor={`${fileInputId}-${kind}`}
                          className={`inline-flex cursor-pointer rounded-xl border border-ink/20 dark:border-white/20 bg-paper px-4 py-2 text-xs font-semibold text-ink shadow-2xs hover:border-accent/40 hover:bg-ink/[0.02] active:scale-[0.98] select-none transition-all duration-150 ${busy ? 'pointer-events-none opacity-50' : ''}`}
                        >
                          {t('chooseFile')}
                        </label>
                      </div>
                    </FileDropZone>
                    {authorFiles.some(
                      (f) => visibleFileKind(f.kind) === kind,
                    ) ? (
                      <ul className="mt-3 divide-y divide-ink/[0.05] dark:divide-white/[0.05]">
                        {authorFiles
                          .filter((f) => visibleFileKind(f.kind) === kind)
                          .map((f) => (
                            <SubmissionFileRow
                              key={f.id}
                              f={f}
                              showRemove={canRemoveFiles}
                              busy={busy}
                              t={t}
                              tWf={tWf}
                              showWorkflowStageBadge={showFileWorkflowStage}
                              showPublicBadge={isPublishedSubmission}
                              editorCanTogglePackage={allowReviewPackageEdits}
                              onTogglePackage={
                                allowReviewPackageEdits
                                  ? (row) => void patchFileReviewStage(row)
                                  : undefined
                              }
                              onDownload={(row) =>
                                void downloadSubmissionFile(row)
                              }
                              onRemove={(fileId) =>
                                requestRemoveSubmissionFile(fileId)
                              }
                            />
                          ))}
                      </ul>
                    ) : null}
                    {kind === 'manuscript' && docxViolations.length > 0 ? (
                      <DocxFormatReport violations={docxViolations} />
                    ) : null}
                    {kind === 'manuscript' &&
                    sub.docxGrammarNotes &&
                    sub.docxGrammarNotes.length > 0 ? (
                      <div className="mt-3 rounded-xl border border-blue-300/60 bg-blue-50/70 dark:bg-blue-950/20 dark:border-blue-500/30 px-4 py-3">
                        <div className="flex items-start gap-2">
                          <svg
                            className="mt-0.5 size-4 shrink-0 text-blue-600 dark:text-blue-400"
                            viewBox="0 0 20 20"
                            fill="currentColor"
                            aria-hidden="true"
                          >
                            <path
                              fillRule="evenodd"
                              d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7-4a1 1 0 11-2 0 1 1 0 012 0zM9 9a.75.75 0 000 1.5h.253a.25.25 0 01.244.304l-.459 2.066A1.75 1.75 0 0010.747 15H11a.75.75 0 000-1.5h-.253a.25.25 0 01-.244-.304l.459-2.066A1.75 1.75 0 009.253 9H9z"
                              clipRule="evenodd"
                            />
                          </svg>
                          <div className="min-w-0 w-full">
                            <p className="text-sm font-semibold text-blue-800 dark:text-blue-300">
                              {t('docxGrammarHeading')}
                            </p>
                            <p className="mt-0.5 text-xs text-blue-700 dark:text-blue-400/80">
                              {t('docxGrammarBody')}
                            </p>
                            <ul className="mt-2 divide-y divide-blue-200/50 dark:divide-blue-700/30">
                              {sub.docxGrammarNotes.map((n, i) => (
                                <li
                                  key={i}
                                  className="py-2 first:pt-0 last:pb-0"
                                >
                                  <p className="text-xs text-blue-800 dark:text-blue-300">
                                    <span className="font-medium">
                                      {t('docxGrammarExcerpt')}:{' '}
                                    </span>
                                    <span className="font-mono bg-blue-100 dark:bg-blue-900/40 px-1 rounded">
                                      &ldquo;{n.excerpt}&rdquo;
                                    </span>
                                  </p>
                                  <p className="mt-0.5 text-xs text-blue-700 dark:text-blue-400">
                                    <span className="font-medium">
                                      {t('docxGrammarSuggestion')}:{' '}
                                    </span>
                                    {n.suggestion}
                                  </p>
                                </li>
                              ))}
                            </ul>
                          </div>
                        </div>
                      </div>
                    ) : null}
                    {kind === 'manuscript' &&
                    canEditConstructor &&
                    CONSTRUCTOR_ENTRY_POINTS_ENABLED ? (
                      <div
                        className={`mt-4 pt-4 border-t border-ink/[0.05] dark:border-white/[0.05] ${
                          hasFieldError(submitFieldErrors, 'presentation')
                            ? 'rounded-lg border border-red-400 p-3 ring-1 ring-red-500/15'
                            : ''
                        }`}
                        data-field-error="presentation"
                      >
                        <ReviewManuscriptPresentationPicker
                          value={reviewPresentation}
                          onChange={(next) => {
                            setReviewPresentation(next);
                            writeReviewManuscriptPresentation(sub.slug, next);
                            clearSubmitFieldError('presentation');
                          }}
                          hasUploadedManuscript={hasUploadedManuscript}
                          hasConstructorDraft={hasConstructorDraft}
                          disabled={busy}
                        />
                      </div>
                    ) : null}
                  </div>
                ))}
              </div>

              {uploadingName && (
                <p className="flex items-center gap-2 text-sm text-ink/70">
                  <Spinner size="sm" />
                  <span className="font-medium text-ink">{uploadingName}</span>
                  <span className="sr-only">{t('uploading')}</span>
                </p>
              )}
              <p className="text-xs text-ink/55">{t('uploadHint')}</p>
              {canEditConstructor && hasConstructorDraft ? (
                <div className="pt-2">
                  <ManuscriptValidationPanel
                    slug={sub.slug}
                    constructorContent={constructorContent}
                    analysis={preSubmitAnalysis}
                    onAnalysisChange={(next) => {
                      setPreSubmitAnalysis(next);
                      invalidateDetail(slug);
                    }}
                    validating={validatingManuscript}
                    onValidatingChange={setValidatingManuscript}
                  />
                </div>
              ) : null}
            </section>
          )}

          {showReadonlyFiles && (
            <section
              className={`${cardRounded} border border-ink/10 dark:border-white/10 bg-surface shadow-xs ${contentPad}`}
            >
              <h2 className="font-serif text-lg font-semibold text-ink">
                {t('attachedFiles')}
              </h2>
              {isEditorView && isPublishedSubmission && (
                <p className="mt-1.5 max-w-2xl text-xs leading-relaxed text-ink/70">
                  {t('attachedFilesPublishedHint')}
                </p>
              )}
              <ul
                className={
                  isEditorView
                    ? 'mt-4 space-y-3'
                    : 'mt-2 divide-y divide-ink/[0.05] dark:divide-white/[0.05]'
                }
              >
                {authorFiles.map((f) => (
                  <SubmissionFileRow
                    key={f.id}
                    f={f}
                    showRemove={false}
                    busy={busy}
                    t={t}
                    tWf={tWf}
                    softRows={isEditorView}
                    showWorkflowStageBadge={showFileWorkflowStage}
                    showPublicBadge={isPublishedSubmission}
                    editorCanTogglePackage={allowReviewPackageEdits}
                    onTogglePackage={
                      allowReviewPackageEdits
                        ? (row) => void patchFileReviewStage(row)
                        : undefined
                    }
                    onDownload={(row) => void downloadSubmissionFile(row)}
                  />
                ))}
              </ul>
            </section>
          )}

          {/* Editor actions */}
          {isEditorView && (
            <section className="rounded-xl border border-ink/10 dark:border-white/10 bg-surface p-6 shadow-xs space-y-4">
              <h2 className="font-serif text-lg font-semibold text-ink">
                {t('editorPanelTitle')}
              </h2>
              <p className="max-w-2xl text-sm leading-relaxed text-ink/70">
                {t('editorPanelHint')}
              </p>
              <div className="pt-2">
                {showCorpusSimilarity && (
                  <CorpusSimilarityPanel slug={sub.slug} />
                )}
              </div>
            </section>
          )}

          {showCorpusSimilarity && !isEditorView && (
            <section
              className={`${cardRounded} border border-ink/10 dark:border-white/10 bg-surface shadow-xs ${contentPad}`}
            >
              <CorpusSimilarityPanel slug={sub.slug} />
            </section>
          )}

          {(isEditorView || isAuthor) && sub.status !== 'draft' && (
            <ReviewRounds
              rounds={roundNumbers.map((round) => ({
                round,
                status: roundStatus(round),
              }))}
              selected={selectedRound}
              activeRound={activeRound}
              onSelect={selectReviewRound}
            >
              {selectedHistory?.submittedAt && (
                <p className="text-sm text-ink/75">
                  {tRound('submitted', {
                    date: formatRoundDate(selectedHistory.submittedAt),
                  })}
                </p>
              )}
              {selectedHistory?.decision ? (
                <section className="space-y-2 rounded-xl border border-accent/20 bg-accent/5 p-4">
                  <h4 className="font-semibold">{tRound('decision')}</h4>
                  <p className="text-sm font-medium">
                    {roundStatus(selectedRound)}
                  </p>
                  {selectedHistory.decision.recordedAt && (
                    <p className="text-xs text-ink/75">
                      {formatRoundDate(selectedHistory.decision.recordedAt)}
                    </p>
                  )}
                  {selectedHistory.decision.message && (
                    <p className="whitespace-pre-wrap text-sm leading-relaxed">
                      {selectedHistory.decision.message}
                    </p>
                  )}
                  {isAuthor &&
                    awaitingRevision &&
                    selectedRound === activeRound - 1 &&
                    canEditConstructor && (
                      <a
                        href="#revise-manuscript"
                        className="inline-block text-sm font-medium text-accent underline underline-offset-4"
                      >
                        {tRound('revise')}
                      </a>
                    )}
                </section>
              ) : (
                !isActiveRound && (
                  <p className="rounded-lg border border-ink/10 p-3 text-sm text-ink/75">
                    {tRound('decisionUnavailable')}
                  </p>
                )
              )}
              {isActiveRound && awaitingRevision && activeRound > 0 && (
                <div className="flex flex-wrap gap-x-4 gap-y-2 text-sm font-medium text-accent">
                  <button
                    type="button"
                    className="underline underline-offset-4"
                    onClick={() => selectReviewRound(activeRound - 1)}
                  >
                    {tRound('previousDecision', { round: activeRound })}
                  </button>
                  {isAuthor && canEditConstructor && (
                    <a
                      href="#revise-manuscript"
                      className="underline underline-offset-4"
                    >
                      {tRound('revise')}
                    </a>
                  )}
                </div>
              )}
              {selectedHistory?.authorResponse?.trim() && (
                <section className="space-y-2 rounded-xl border border-ink/10 p-4">
                  <h4 className="font-semibold">
                    {t('resubmitResponseLabel')}
                  </h4>
                  <p className="whitespace-pre-wrap text-sm leading-relaxed">
                    {selectedHistory.authorResponse}
                  </p>
                  {selectedRound > 0 &&
                    roundHistory.get(selectedRound - 1)?.decision && (
                      <button
                        type="button"
                        className="text-sm font-medium text-accent underline underline-offset-4"
                        onClick={() => selectReviewRound(selectedRound - 1)}
                      >
                        {tRound('previousDecision', { round: selectedRound })}
                      </button>
                    )}
                </section>
              )}
              {(visibleRoundFiles.length > 0 ||
                workingReviewPackage ||
                !isActiveRound) && (
                <section className="space-y-2 rounded-xl border border-ink/10 p-4">
                  <h4 className="font-semibold">{tRound('package')}</h4>
                  {visibleRoundFiles.length > 0 ? (
                    renderRoundAttachments(visibleRoundFiles)
                  ) : (
                    <p className="text-sm text-ink/75">
                      {tRound('packageUnavailable')}
                    </p>
                  )}
                </section>
              )}
              {isAuthor &&
                !isEditorView &&
                awaitingRevision &&
                isActiveRound &&
                canEditConstructor && (
                  <div className="rounded-2xl border border-ink/10 dark:border-white/10 bg-surface p-6 shadow-xs space-y-1.5">
                    <label
                      htmlFor="author-response-to-reviewers"
                      className="text-xs font-semibold text-ink"
                    >
                      {t('resubmitResponseLabel')}
                    </label>
                    <p className="text-[10px] text-ink/50">
                      {t('resubmitResponseHint')}
                    </p>
                    <textarea
                      id="author-response-to-reviewers"
                      value={authorResponseToReviewers}
                      onChange={(e) =>
                        setAuthorResponseToReviewers(e.target.value)
                      }
                      placeholder={t('resubmitResponsePlaceholder')}
                      disabled={busy}
                      rows={4}
                      maxLength={8000}
                      className="w-full rounded-lg border border-ink/15 dark:border-white/15 bg-paper px-3 py-2 text-xs text-ink placeholder:text-ink/40 focus:outline-none focus:ring-2 focus:ring-accent/40 disabled:opacity-50"
                    />
                  </div>
                )}

              {isEditorView && (
                <section
                  className={`${cardRounded} border border-ink/10 dark:border-white/10 bg-surface shadow-xs ${contentPad}`}
                >
                  <h2 className="font-serif text-lg font-semibold text-ink">
                    {t('reviewsSectionEditor')}
                  </h2>
                  <div className="mt-4">
                    {detail?.assignmentsLoadFailed ? (
                      <p role="alert" className="text-sm">
                        {tRound('assignmentsLoadFailed')}{' '}
                        <button
                          type="button"
                          className="text-accent underline"
                          onClick={() => void detailQuery.refetch()}
                        >
                          {tApi('retry')}
                        </button>
                      </p>
                    ) : (
                      <ReviewConsensusPanel
                        assignments={editorAssignmentRows}
                        reviews={editorReviews}
                      />
                    )}
                  </div>
                  {reviewsError && (
                    <p className="mt-3 text-sm text-red-700">{reviewsError}</p>
                  )}
                  {!reviewsError && editorReviews.length === 0 && (
                    <p className="mt-3 text-sm text-ink/65">
                      {t('reviewsEmpty')}
                    </p>
                  )}
                  {!reviewsError &&
                    editorReviews.some(
                      (r) => !assignmentReportIds.has(r.assignmentId),
                    ) && (
                      <ul className="mt-4 space-y-6">
                        {editorReviews
                          .filter(
                            (r) => !assignmentReportIds.has(r.assignmentId),
                          )
                          .map((r) => {
                            return <li key={r.id}>{renderRoundReport(r)}</li>;
                          })}
                      </ul>
                    )}
                </section>
              )}

              {/* Active assignments and email reminders */}
              {editorAssignmentRows.length > 0 && (
                <div className="space-y-3 pt-4 border-t border-ink/[0.06] dark:border-white/[0.06]">
                  <h3 className="font-serif text-sm font-semibold text-ink">
                    {t('editorAssignmentsTitle')}
                  </h3>
                  <div className="space-y-3">
                    {editorAssignmentRows.map((a) => {
                      const name =
                        a.reviewer?.displayName?.trim() ||
                        a.reviewer?.email?.trim() ||
                        a.reviewerId;
                      const asg = a.slug ? String(a.slug) : '';
                      const remList = asg
                        ? (assignmentReminders[asg] ?? [])
                        : [];
                      const remindersFailed = asg
                        ? reminderLoadFailedByAssignment[asg] === true
                        : false;
                      const reviewForAssignment = editorReviews.find(
                        (r) => r.assignmentId === a.id,
                      );
                      return (
                        <div
                          key={a.id}
                          className="rounded-xl border border-ink/10 dark:border-white/10 bg-paper/60 p-4 space-y-3"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => setStatsReviewerId(a.reviewerId)}
                              className="font-medium text-xs text-ink truncate max-w-[120px] text-start hover:text-accent hover:underline"
                              title={tReviewerBrowser('viewProfile')}
                              dir="auto"
                            >
                              {name}
                            </button>
                            <div className="flex items-center gap-1.5">
                              {reviewForAssignment && (
                                <span className="rounded-full bg-accent/10 px-2 py-0.5 text-[10px] font-semibold text-accent">
                                  {recommendationLabel(
                                    reviewForAssignment.recommendation,
                                    tCommon,
                                  )}
                                </span>
                              )}
                              <span
                                className={assignmentStatusPillClass(a.status)}
                              >
                                {assignmentStatusLabel(a.status, tAssign)}
                              </span>
                            </div>
                          </div>
                          <dl className="flex flex-wrap gap-x-4 gap-y-2 text-xs text-ink/75">
                            {(
                              [
                                ['invitedAt', a.assignedAt],
                                ['responseDue', a.responseDueAt],
                                ['reviewDue', a.reviewDueAt],
                              ] as const
                            ).map(
                              ([label, date]) =>
                                date && (
                                  <div key={label}>
                                    <dt className="font-medium">
                                      {tRound(label)}
                                    </dt>
                                    <dd>{formatRoundDate(date)}</dd>
                                  </div>
                                ),
                            )}
                          </dl>
                          {reviewForAssignment &&
                            renderRoundReport(reviewForAssignment)}
                          {renderRoundAttachments(
                            reviewerResponseFiles.filter(
                              (file) => file.reviewAssignmentId === a.id,
                            ),
                          )}
                          <details className="border-t border-ink/10 dark:border-white/10 pt-3 space-y-2 text-xs">
                            <summary className="cursor-pointer font-semibold text-ink">
                              {t('emailRemindersTitle')}
                            </summary>
                            {canManageReminders && (
                              <p className="text-[10px] leading-relaxed text-ink/55">
                                {t('emailRemindersHint')}
                              </p>
                            )}
                            {!a.slug ? (
                              <p className="text-amber-700">
                                {t('reminderNoSlug')}
                              </p>
                            ) : remindersFailed ? (
                              <p className="text-red-700 dark:text-red-400">
                                {t('reminderLoadFailed')}
                              </p>
                            ) : remList.length === 0 ? (
                              <p className="text-ink/40">
                                {t('reminderNoneScheduled')}
                              </p>
                            ) : (
                              <div className="space-y-3">
                                {remList.map((r) => {
                                  const rescheduleValue =
                                    reminderRescheduleInputValue(
                                      reminderRescheduleAt,
                                      r.id,
                                      r.sendAt,
                                    );
                                  return (
                                    <div
                                      key={r.id}
                                      className="p-2 rounded-lg bg-ink/5 dark:bg-white/5 space-y-2 border border-ink/[0.03]"
                                    >
                                      <div className="flex items-center justify-between text-[10px] font-medium">
                                        <span className="text-ink/50">
                                          {r.kind === 'review_overdue'
                                            ? t('reminderKindOverdue')
                                            : t('reminderKindDueSoon')}
                                        </span>
                                        <span className="px-1 py-0.5 rounded bg-ink/10 dark:bg-white/10 font-mono text-[9px]">
                                          {r.status}
                                        </span>
                                      </div>
                                      <p className="text-[10px] text-ink/65">
                                        <span className="font-medium text-ink/50">
                                          {t('reminderSendAt')}:{' '}
                                        </span>
                                        <time
                                          className="font-mono"
                                          dateTime={r.sendAt}
                                        >
                                          {new Date(r.sendAt).toLocaleString(
                                            locale,
                                            {
                                              dateStyle: 'short',
                                              timeStyle: 'short',
                                            },
                                          )}
                                        </time>
                                      </p>
                                      {r.status === 'pending' &&
                                        canManageReminders && (
                                          <div className="flex flex-col gap-1.5 pt-1.5 border-t border-ink/[0.05] dark:border-white/[0.05]">
                                            <label className="text-[10px] font-medium text-ink/55">
                                              {t(
                                                'reminderReschedulePlaceholder',
                                              )}
                                            </label>
                                            <DateTimePicker
                                              size="sm"
                                              minDate={
                                                new Date(
                                                  new Date(
                                                    Date.now() +
                                                      REMINDER_MIN_LEAD_MS,
                                                  ).setHours(0, 0, 0, 0),
                                                )
                                              }
                                              value={fromLocalDateTime(
                                                rescheduleValue,
                                              )}
                                              onChange={(d) =>
                                                setReminderRescheduleAt(
                                                  (prev) => ({
                                                    ...prev,
                                                    [r.id]: d
                                                      ? toLocalDateTime(d)
                                                      : '',
                                                  }),
                                                )
                                              }
                                            />
                                            <div className="flex items-center gap-1">
                                              <button
                                                type="button"
                                                disabled={
                                                  busy ||
                                                  !rescheduleValue.trim()
                                                }
                                                className="flex-1 rounded bg-ink/80 hover:bg-ink dark:bg-white/80 dark:hover:bg-white dark:text-paper px-2 py-1 text-[9px] font-semibold text-paper disabled:opacity-50 transition-colors"
                                                onClick={() =>
                                                  void patchReminderSendAt(
                                                    asg,
                                                    r.id,
                                                  )
                                                }
                                              >
                                                {t('reminderApplyReschedule')}
                                              </button>
                                              <button
                                                type="button"
                                                disabled={busy}
                                                className="rounded border border-red-200 dark:border-red-900/30 px-2 py-1 text-[9px] font-semibold text-red-800 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/20 disabled:opacity-50 transition-colors"
                                                onClick={() =>
                                                  void cancelReminderRow(
                                                    asg,
                                                    r.id,
                                                  )
                                                }
                                              >
                                                {t('reminderCancel')}
                                              </button>
                                            </div>
                                          </div>
                                        )}
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </details>
                          {asg && (
                            <EditorAssignmentDiscussion assignmentSlug={asg} />
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
              {!isEditorView && (authorReviews.length > 0 || reviewsError) && (
                <section
                  className={`${cardRounded} border border-ink/10 dark:border-white/10 bg-surface shadow-xs ${contentPad}`}
                >
                  <h2 className="font-serif text-lg font-semibold text-ink">
                    {t('reviewsSectionAuthor')}
                  </h2>
                  {reviewsError && (
                    <p className="mt-3 text-sm text-red-700">{reviewsError}</p>
                  )}
                  <ul className="mt-4 space-y-5">
                    {authorReviews.map((r, idx) => {
                      const submitted = new Date(r.submittedAt).toLocaleString(
                        locale,
                        {
                          dateStyle: 'medium',
                          timeStyle: 'short',
                        },
                      );
                      return (
                        <li
                          key={r.id}
                          className="rounded-xl border border-ink/10 dark:border-white/10 bg-paper/50 p-4 sm:p-5"
                        >
                          <p className="text-sm font-bold text-ink">
                            {t('reviewFeedbackItem', { n: idx + 1 })}
                          </p>
                          <p className="mt-1 text-xs text-ink/50">
                            {t('reviewSubmitted')}: {submitted}
                          </p>
                          <p className="mt-3 whitespace-pre-wrap text-sm leading-relaxed text-ink/80 font-sans">
                            {r.commentsForAuthor}
                          </p>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              )}

              {(isEditorView
                ? reviewerResponseFiles.some(
                    (file) =>
                      !assignmentReportIds.has(file.reviewAssignmentId ?? ''),
                  )
                : reviewerResponseFiles.length > 0) && (
                <section
                  className={`${cardRounded} border border-ink/10 dark:border-white/10 bg-surface shadow-xs ${contentPad}`}
                >
                  <h2 className="font-serif text-lg font-semibold text-ink">
                    {t('reviewerFeedbackFiles')}
                  </h2>
                  <p className="mt-1.5 max-w-2xl text-xs leading-relaxed text-ink/70">
                    {t('reviewerFeedbackFilesHint')}
                  </p>
                  <ul className="mt-2 divide-y divide-ink/[0.05] dark:divide-white/[0.05]">
                    {reviewerResponseFiles
                      .filter(
                        (file) =>
                          !isEditorView ||
                          !assignmentReportIds.has(
                            file.reviewAssignmentId ?? '',
                          ),
                      )
                      .map((f) => (
                        <SubmissionFileRow
                          key={f.id}
                          f={f}
                          showRemove={false}
                          busy={busy}
                          t={t}
                          tWf={tWf}
                          onDownload={(row) => void downloadSubmissionFile(row)}
                        />
                      ))}
                  </ul>
                </section>
              )}

              <ReviewRoundDiscussions
                key={selectedRound}
                submissionSlug={sub.slug}
                round={selectedRound}
                allowCreate={isActiveRound}
                allowOrder={isEditorView}
              />
              {isAuthor &&
                !isEditorView &&
                !reviewsError &&
                authorReviews.length === 0 &&
                reviewerResponseFiles.length === 0 && (
                  <p className="text-sm text-ink/75">
                    {tRound('noAuthorFeedback')}
                  </p>
                )}
              {allowReviewPackageEdits && (
                <div className="rounded-xl border border-ink/10 dark:border-white/10 bg-paper/40 p-4 space-y-3">
                  <div className="flex flex-col gap-1 text-xs font-medium text-ink">
                    <span id={reviewMethodSelectId}>
                      {t('reviewMethodLabel')}
                    </span>
                    <SimpleSelect
                      value={sub.reviewMethod ?? 'double_anonymous'}
                      onValueChange={(v) => void patchReviewMethod(v)}
                      options={[
                        { value: 'open', label: t('reviewMethod_open') },
                        {
                          value: 'anonymous',
                          label: t('reviewMethod_anonymous'),
                        },
                        {
                          value: 'double_anonymous',
                          label: t('reviewMethod_double_anonymous'),
                        },
                      ]}
                      disabled={busy}
                      className="w-full"
                      aria-labelledby={reviewMethodSelectId}
                    />
                  </div>
                  <p className="text-[10px] leading-relaxed text-ink/65">
                    {t('reviewMethodHint')}
                  </p>
                  <p className="text-[10px] leading-relaxed text-amber-800 dark:text-amber-400">
                    {t('reviewPackageEditorHint')}
                  </p>
                </div>
              )}

              {/* Assign Reviewer Box */}
              {canAssignReviewer && (
                <div className="rounded-xl border border-ink/10 dark:border-white/10 bg-paper/40 p-4 space-y-3">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-ink/40">
                    {t('assignReviewerSidebar')}
                  </h3>
                  {canAssignReviewer ? (
                    <>
                      <p className="text-[10px] text-ink/50">
                        {t('editorAssignColumnHint')}
                      </p>
                      {editorAssignmentRows.some(
                        (a) =>
                          a.status === 'invited' || a.status === 'accepted',
                      ) && (
                        <p className="text-[10px] text-ink/60">
                          {t('reviewerAssignAdditionalHint')}
                        </p>
                      )}
                      <ReviewerSuggestionsPanel
                        slug={sub.slug}
                        disabled={busy}
                        onPick={setReviewerPick}
                      />
                      <ReviewerPickerField
                        slug={sub.slug}
                        selectedId={reviewerPick}
                        onSelect={setReviewerPick}
                        disabled={busy}
                      />
                      <div className="grid grid-cols-2 items-stretch gap-2">
                        <div className="flex flex-col justify-end gap-1">
                          <label className="text-[10px] font-semibold uppercase tracking-wide text-ink/50">
                            {t('assignResponseDue')}
                          </label>
                          <DatePicker
                            size="sm"
                            value={responseDueDate}
                            onChange={(d) =>
                              setAssignResponseDue(d ? toIsoDay(d) : '')
                            }
                            minDate={today}
                            maxDate={reviewDueDate}
                            disabled={busy}
                          />
                        </div>
                        <div className="flex flex-col justify-end gap-1">
                          <label className="text-[10px] font-semibold uppercase tracking-wide text-ink/50">
                            {t('assignReviewDue')}
                          </label>
                          <DatePicker
                            size="sm"
                            value={reviewDueDate}
                            onChange={(d) =>
                              setAssignReviewDue(d ? toIsoDay(d) : '')
                            }
                            minDate={earliestReviewDate}
                            disabled={busy}
                          />
                        </div>
                      </div>
                      <div className="flex flex-col gap-1">
                        <label className="text-[10px] font-semibold uppercase tracking-wide text-ink/50">
                          {t('assignEditorInstructions')}
                        </label>
                        <textarea
                          rows={3}
                          value={assignEditorInstructions}
                          onChange={(e) =>
                            setAssignEditorInstructions(e.target.value)
                          }
                          disabled={busy}
                          maxLength={10000}
                          placeholder={t('assignEditorInstructionsHint')}
                          className="rounded-md border border-ink/15 bg-surface px-2 py-1 text-xs text-ink placeholder:text-ink/35 focus:outline-none focus:ring-1 focus:ring-accent disabled:opacity-50 resize-none"
                        />
                      </div>
                      <Button
                        disabled={
                          busy ||
                          !reviewerPick.trim() ||
                          selectedReviewer?.blockReason != null
                        }
                        onClick={() => void assignReviewer()}
                        className="w-full text-xs font-bold"
                      >
                        {t('assignReviewer')}
                      </Button>
                    </>
                  ) : null}
                </div>
              )}
              {/* Set Status Box. A recommend-only section editor writes text instead. */}
              {canRecordDecision &&
              isActiveRound &&
              canConfigureReviewForStatus ? (
                <div className="rounded-xl border border-ink/10 dark:border-white/10 bg-paper/40 p-4 space-y-3">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-ink/40">
                    {tRound('decisionActions')}
                  </h3>
                  <p className="text-[10px] text-ink/50">
                    {t('editorWorkflowColumnHint')}
                  </p>
                  <div className="flex flex-col gap-1 text-sm font-medium text-ink">
                    <span id="status-select-label" className="sr-only">
                      {t('setStatus')}
                    </span>
                    <SimpleSelect
                      value={statusPick}
                      onValueChange={setStatusPick}
                      options={statuses.map((s) => ({
                        value: s,
                        label:
                          s === 'rejected'
                            ? sub.status === 'submitted'
                              ? tSub('stRejectedDeskReject')
                              : tSub('stRejectedPostReview')
                            : submissionStatusLabel(s, tSub),
                      }))}
                      className="w-full"
                      aria-labelledby="status-select-label"
                    />
                  </div>
                  {statusPick === 'revisions_requested' && (
                    <fieldset className="space-y-1.5">
                      <legend className="text-xs font-semibold text-ink">
                        {t('revisionSeverityLabel')}
                      </legend>
                      <p className="text-[10px] text-ink/50">
                        {t('revisionSeverityHint')}
                      </p>
                      <div className="flex gap-2">
                        {REVISION_SEVERITIES.map((sev) => (
                          <label
                            key={sev}
                            className={`flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-[11px] font-semibold transition-colors ${
                              revisionSeverity === sev
                                ? 'border-accent bg-accent/10 text-accent'
                                : 'border-ink/15 dark:border-white/15 bg-paper text-ink/70 hover:border-accent/40'
                            } ${busy ? 'pointer-events-none opacity-50' : ''}`}
                          >
                            <input
                              type="radio"
                              name="revision-severity"
                              className="sr-only"
                              checked={revisionSeverity === sev}
                              disabled={busy}
                              onChange={() => setRevisionSeverity(sev)}
                            />
                            {revisionSeverityLabel(sev, t)}
                          </label>
                        ))}
                      </div>
                    </fieldset>
                  )}
                  {isEditorDecisionStatus(statusPick) &&
                    reviewerResponseFiles.length > 0 && (
                      <fieldset className="space-y-1.5">
                        <legend className="text-xs font-semibold text-ink">
                          {t('releaseFilesLabel')}
                        </legend>
                        <p className="text-[10px] text-ink/50">
                          {t('releaseFilesHint')}
                        </p>
                        <ul className="space-y-1.5">
                          {reviewerResponseFiles.map((f) => {
                            const alreadyReleased =
                              f.releasedToAuthorAt != null;
                            return (
                              <li key={f.id}>
                                <label
                                  className={`flex items-start gap-2 rounded-lg border border-ink/10 dark:border-white/10 bg-paper px-3 py-2 text-[11px] ${
                                    alreadyReleased || busy
                                      ? 'opacity-60'
                                      : 'cursor-pointer hover:border-accent/40'
                                  }`}
                                >
                                  <input
                                    type="checkbox"
                                    className="mt-0.5 size-3.5 accent-[var(--accent)]"
                                    disabled={busy || alreadyReleased}
                                    checked={
                                      alreadyReleased ||
                                      releaseFileIds.includes(f.id)
                                    }
                                    onChange={(e) =>
                                      setReleaseFileIds((prev) =>
                                        e.target.checked
                                          ? [...prev, f.id]
                                          : prev.filter((id) => id !== f.id),
                                      )
                                    }
                                  />
                                  <span className="min-w-0">
                                    <span className="block font-semibold text-ink">
                                      {reviewerLabelForFile(f)}
                                    </span>
                                    <span className="block truncate text-ink/50">
                                      {f.originalName}
                                    </span>
                                    {alreadyReleased && (
                                      <span className="block text-emerald-600 dark:text-emerald-400">
                                        {t('releaseFilesAlreadyReleased')}
                                      </span>
                                    )}
                                  </span>
                                </label>
                              </li>
                            );
                          })}
                        </ul>
                      </fieldset>
                    )}
                  {isEditorDecisionStatus(statusPick) &&
                    shareableReviews.length > 0 && (
                      <fieldset className="space-y-2 rounded-lg border border-ink/10 p-3">
                        <legend className="px-1 text-xs font-semibold text-ink">
                          {t('releaseReviewsLabel')}
                        </legend>
                        <p className="text-xs text-ink/60">
                          {t('releaseReviewsHint')}
                        </p>
                        <ul className="space-y-3">
                          {shareableReviews.map((review) => {
                            const name =
                              review.assignment?.reviewer?.displayName?.trim() ||
                              review.assignment?.reviewer?.email?.trim();
                            return (
                              <li key={review.id}>
                                <label className="flex items-start gap-2 text-xs font-semibold text-ink">
                                  <input
                                    type="checkbox"
                                    checked={releaseReviewIds.includes(
                                      review.id,
                                    )}
                                    disabled={busy}
                                    onChange={(event) =>
                                      setReleaseReviewIds((ids) =>
                                        event.target.checked
                                          ? [...ids, review.id]
                                          : ids.filter(
                                              (id) => id !== review.id,
                                            ),
                                      )
                                    }
                                  />
                                  {name
                                    ? t('reviewFrom', { name })
                                    : t('reviewReviewerUnknown')}
                                </label>
                                <p className="mt-1 max-h-32 overflow-auto whitespace-pre-wrap break-words text-xs text-ink/75">
                                  {review.commentsForAuthor}
                                </p>
                              </li>
                            );
                          })}
                        </ul>
                      </fieldset>
                    )}
                  {isEditorDecisionStatus(statusPick) && (
                    <div className="space-y-1.5">
                      <label
                        htmlFor="message-for-author"
                        className="text-xs font-semibold text-ink"
                      >
                        {t('messageForAuthorLabel')}
                      </label>
                      <p className="text-[10px] text-ink/50">
                        {t('messageForAuthorHint')}
                      </p>
                      <textarea
                        id="message-for-author"
                        value={messageForAuthor}
                        onChange={(e) => setMessageForAuthor(e.target.value)}
                        placeholder={t('messageForAuthorPlaceholder')}
                        disabled={busy}
                        rows={4}
                        maxLength={4000}
                        className="w-full rounded-lg border border-ink/15 dark:border-white/15 bg-paper px-3 py-2 text-xs text-ink placeholder:text-ink/40 focus:outline-none focus:ring-2 focus:ring-accent/40 disabled:opacity-50"
                      />
                    </div>
                  )}
                  <button
                    type="button"
                    disabled={busy || statusPick === sub.status}
                    onClick={() => {
                      if (isEditorDecisionStatus(statusPick))
                        setDecisionConfirmationRound(selectedRound);
                      else void updateStatus(selectedRound);
                    }}
                    className="w-full rounded-xl bg-ink text-paper dark:bg-white dark:text-paper px-4 py-2.5 text-xs font-bold shadow-2xs hover:bg-ink/90 active:scale-[0.98] select-none transition-all duration-150 disabled:opacity-50"
                  >
                    {isEditorDecisionStatus(statusPick)
                      ? tRound('recordDecision')
                      : t('applyStatus')}
                  </button>
                </div>
              ) : null}
            </ReviewRounds>
          )}

          {sub && me && (
            <CopyeditSection
              files={sub.files ?? []}
              submissionSlug={sub.slug}
              submissionStatus={sub.status}
              productionStartedAt={sub.productionStartedAt}
              isAuthor={isAuthor}
              isEditor={isEditorView}
              permissions={me.permissions}
              onReload={() => invalidateDetail(slug)}
            />
          )}
          {sub.status !== 'draft' && (
            <WorkflowDiscussions
              key={sub.slug}
              submissionSlug={sub.slug}
              allowOrder={isEditorView}
            />
          )}
        </div>

        {/* Right Column (Sidebar Widgets) */}
        <div className="lg:col-span-4 space-y-6">
          {/* Author Submissions Readiness Checklist */}
          {isAuthor &&
            !isEditorView &&
            (sub.status === 'draft' ||
              sub.status === 'revisions_requested') && (
              <div className="rounded-2xl border border-ink/10 dark:border-white/10 bg-surface p-6 shadow-xs space-y-6 relative overflow-hidden">
                <div className="absolute -right-16 -top-16 size-36 rounded-full bg-accent/5 blur-2xl" />

                <div className="flex items-center justify-between border-b border-ink/[0.06] dark:border-white/[0.06] pb-3">
                  <h3 className="font-serif text-base font-semibold text-ink">
                    {t('readinessTitle')}
                  </h3>
                  <span className="rounded-full bg-accent/10 px-2 py-0.5 text-[10px] font-bold text-accent uppercase tracking-wider">
                    {progressPercent}%
                  </span>
                </div>

                {/* Circular Progress and stats */}
                <div className="flex items-center gap-4">
                  <CircularProgress value={progressPercent} size={64} />
                  <div className="min-w-0 flex-1 space-y-1">
                    <p className="text-xs font-semibold text-ink">
                      {t('readinessRequirements')}
                    </p>
                    <p className="text-[11px] text-ink/50 leading-relaxed">
                      {t('readinessProgress', {
                        completed: completedSteps,
                        total: totalSteps,
                      })}
                    </p>
                  </div>
                </div>

                {/* Task list */}
                <ul className="space-y-3 pt-2 text-xs">
                  <li className="flex items-center gap-3">
                    <span
                      className={`flex size-5 shrink-0 items-center justify-center rounded-full border transition-all duration-300 ${
                        hasTitle && hasAbstract
                          ? 'border-emerald-500 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                          : 'border-ink/20 dark:border-white/20 bg-paper text-transparent'
                      }`}
                    >
                      ✓
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold text-ink">
                        {t('readinessEnglishTitleAbstract')}
                      </p>
                      <p className="text-[10px] text-ink/50">
                        {t('readinessEnglishHint')}
                      </p>
                    </div>
                  </li>

                  <li className="flex items-center gap-3">
                    <span
                      className={`flex size-5 shrink-0 items-center justify-center rounded-full border transition-all duration-300 ${
                        sub.titleAr?.trim() && sub.abstractAr?.trim()
                          ? 'border-emerald-500 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                          : 'border-ink/10 dark:border-white/10 bg-paper/30 text-transparent'
                      }`}
                    >
                      ✓
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold text-ink/80">
                        {t('readinessArabicTitleAbstract')}{' '}
                        <span className="text-[10px] font-normal text-ink/40">
                          ({t('readinessOptional')})
                        </span>
                      </p>
                      <p className="text-[10px] text-ink/40">
                        {t('readinessArabicHint')}
                      </p>
                    </div>
                  </li>

                  <li className="flex items-center gap-3">
                    <span
                      className={`flex size-5 shrink-0 items-center justify-center rounded-full border transition-all duration-300 ${
                        hasManuscript
                          ? 'border-emerald-500 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                          : 'border-ink/20 dark:border-white/20 bg-paper text-transparent'
                      }`}
                    >
                      ✓
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold text-ink">
                        {t('readinessManuscriptFile')}
                      </p>
                      <p className="text-[10px] text-ink/50">
                        {hasManuscript
                          ? hasConstructorDraft
                            ? t('readinessConstructorDraft')
                            : t('readinessUploadedDocument')
                          : t('readinessNoFile')}
                      </p>
                    </div>
                  </li>
                </ul>

                {/* Submit Section inside Checklist */}
                {canEditConstructor && (
                  <div className="pt-4 border-t border-ink/[0.06] dark:border-white/[0.06] space-y-3">
                    <p className="text-[10px] text-ink/50 leading-relaxed">
                      {t('submitIrreversibleHint')}
                    </p>
                    <Button
                      disabled={submitDisabled}
                      onClick={() =>
                        handleSubmitClick(() => void submitForReview())
                      }
                      className="w-full py-3 text-xs font-bold"
                    >
                      {effectiveSubmitButtonLabel}
                    </Button>
                  </div>
                )}
              </div>
            )}

          {/* Author Submission Workflow Stage Tracker */}
          {isAuthor && !isEditorView && sub.status !== 'draft' && (
            <SubmissionStatusTimeline
              status={sub.status}
              productionStartedAt={sub.productionStartedAt}
              revisionSeverity={sub.revisionSeverity}
              revisionRound={sub.revisionRound}
              reviewProgress={sub.reviewProgress}
              reviewProgressSummary={sub.reviewProgressSummary}
              locale={locale}
            />
          )}

          {/* Editor Command Center in Sidebar */}
          {isEditorView && (
            <div className="rounded-2xl border border-ink/10 dark:border-white/10 bg-surface p-6 shadow-xs space-y-6 relative overflow-hidden">
              <div className="absolute -right-16 -top-16 size-36 rounded-full bg-accent/5 blur-2xl" />

              <div className="flex items-center justify-between border-b border-ink/[0.06] dark:border-white/[0.06] pb-3">
                <h2 className="font-serif text-base font-semibold text-ink">
                  {t('editorCommandCenter')}
                </h2>
                <span className="rounded-full bg-accent/10 px-2 py-0.5 text-[9px] font-bold text-accent uppercase tracking-wider">
                  {t('editorAdminBadge')}
                </span>
              </div>

              <SectionAssignmentPanel
                submission={sub}
                meId={me.id}
                canRecordDecision={canRecordDecision}
              />

              {isPublishedSubmission &&
                me.permissions.includes(
                  PERMISSION_SLUGS.SUBMISSION_VIEW_EDITOR_QUEUE,
                ) && (
                  <div className="rounded-xl border border-red-200/80 dark:border-red-900/50 bg-red-50/60 dark:bg-red-950/20 p-4 space-y-2">
                    <p className="text-[10px] leading-relaxed text-ink/65">
                      {t('retractHint')}
                    </p>
                    <Button
                      variant="danger-soft"
                      disabled={busy}
                      onClick={() => setRetractConfirmOpen(true)}
                      className="w-full text-xs font-bold"
                    >
                      {t('retractButton')}
                    </Button>
                  </div>
                )}

              <ReviewerStatsDialog
                slug={sub.slug}
                reviewerId={statsReviewerId}
                onOpenChange={(o) => {
                  if (!o) setStatsReviewerId(null);
                }}
              />
            </div>
          )}
        </div>
      </div>
    </main>
  );
}
