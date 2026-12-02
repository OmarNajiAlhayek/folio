'use client';

import { useCallback, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { useQueryClient } from '@tanstack/react-query';
import { apiJson, apiUpload } from '@/lib/api';
import { useInvalidateSubmissionsList } from '@/lib/queries/submissions';
import { toast } from '@/lib/toast';
import { useToastApiError } from '@/lib/use-toast-api-error';
import { PERMISSION_SLUGS } from '@/lib/permissions';
import { FileDropZone } from '@/components/ui/file-drop-zone';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { SearchableSelect } from '@/components/ui/searchable-select';
import { PublishIssuePicker } from '@/components/copyedit/PublishIssuePicker';
import { statusPillClass } from '@/lib/submission-list-ui';
import { fileExceedsUploadLimit, MAX_UPLOAD_MB } from '@/lib/validation';
import { ACCEPT_MANUSCRIPT } from '@/lib/upload-accept';

type CopyeditorCandidate = {
  id: string;
  displayName: string;
  email: string;
};

type CopyeditNoteRow = {
  id: string;
  assignmentId: string;
  assignmentSlug?: string;
  round: number;
  noteForAuthor: string;
  noteToEditorOnly?: string;
  submittedAt: string;
  assignmentStatus?: string;
  copyeditor?: { id: string; displayName: string };
};

type CopyeditAssignmentRow = {
  id: string;
  slug: string | null;
  status: string;
  copyeditor?: { id: string; displayName: string; email: string };
  notes?: CopyeditNoteRow[];
};

export function CopyeditSection({
  submissionSlug,
  submissionStatus,
  productionStartedAt,
  files,
  isAuthor,
  isEditor,
  permissions,
  onReload,
}: {
  submissionSlug: string;
  submissionStatus: string;
  productionStartedAt?: string | null;
  files: {
    id: string;
    kind?: string;
    originalName: string;
    mimeType: string;
  }[];
  isAuthor: boolean;
  isEditor: boolean;
  permissions: string[];
  onReload: () => void;
}) {
  const t = useTranslations('Copyedit');
  const tDiscussion = useTranslations('Discussions');
  const queryClient = useQueryClient();
  const invalidateSubmissionsList = useInvalidateSubmissionsList();
  const canAssign = permissions.includes(
    PERMISSION_SLUGS.SUBMISSION_ASSIGN_COPYEDITOR,
  );
  const [candidates, setCandidates] = useState<CopyeditorCandidate[]>([]);
  const [selectedCopyeditor, setSelectedCopyeditor] = useState('');
  const [fileId, setFileId] = useState('');
  const [publishIssueId, setPublishIssueId] = useState('');
  const [productionMembers, setProductionMembers] = useState<string[]>([]);
  const [assignments, setAssignments] = useState<CopyeditAssignmentRow[]>([]);
  const [notes, setNotes] = useState<CopyeditNoteRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [confirmRemove, setConfirmRemove] =
    useState<CopyeditAssignmentRow | null>(null);
  const showApiError = useToastApiError();

  const load = useCallback(async () => {
    const noteRows = await apiJson<CopyeditNoteRow[]>(
      `/submissions/${submissionSlug}/copyedit-notes`,
    );
    setNotes(noteRows);
    if (isEditor) {
      const rows = await apiJson<CopyeditAssignmentRow[]>(
        `/submissions/${submissionSlug}/copyedit-assignments`,
      );
      setAssignments(rows);
    }
  }, [submissionSlug, isEditor]);

  useEffect(() => {
    if (!isAuthor && !isEditor) return;
    void load().catch((err) => {
      showApiError(err, t('sectionLoadFailed'), {
        id: 'copyedit-section-load',
      });
    });
  }, [isAuthor, isEditor, load, showApiError, t]);

  useEffect(() => {
    if (!canAssign || submissionStatus !== 'accepted') return;
    void apiJson<CopyeditorCandidate[]>('/users/copyeditor-candidates')
      .then(setCandidates)
      .catch((err) => {
        showApiError(err, t('candidatesLoadFailed'), {
          id: 'copyedit-candidates-load',
        });
      });
  }, [canAssign, submissionStatus, showApiError, t]);

  async function assignCopyeditor() {
    if (!selectedCopyeditor) return;
    setBusy(true);
    try {
      await apiJson(`/submissions/${submissionSlug}/copyedit-assignments`, {
        method: 'POST',
        body: JSON.stringify({ copyeditorId: selectedCopyeditor }),
      });
      toast.success(t('assigned'));
      setSelectedCopyeditor('');
      onReload();
      await load();
    } catch (err) {
      showApiError(err, t('assignFailed'), { id: 'copyedit-assign' });
    } finally {
      setBusy(false);
    }
  }

  async function unassign(assignment: CopyeditAssignmentRow) {
    setBusy(true);
    try {
      await apiJson(
        `/submissions/${submissionSlug}/copyedit-assignments/${assignment.id}`,
        { method: 'DELETE' },
      );
      toast.success(t('unassigned'));
      onReload();
      await load();
    } catch (err) {
      showApiError(err, t('unassignFailed'), { id: 'copyedit-unassign' });
    } finally {
      setBusy(false);
    }
  }

  async function markReady(assignmentSlug: string) {
    setBusy(true);
    try {
      await apiJson(`/copyedit-assignments/${assignmentSlug}/ready`, {
        method: 'POST',
      });
      toast.success(t('markedReady'));
      void invalidateSubmissionsList();
      onReload();
      await load();
    } catch (err) {
      showApiError(err, t('readyFailed'), { id: 'copyedit-mark-ready' });
    } finally {
      setBusy(false);
    }
  }

  async function startProduction() {
    setBusy(true);
    try {
      await apiJson(
        `/submissions/${encodeURIComponent(submissionSlug)}/production`,
        {
          method: 'POST',
          body: JSON.stringify({ participantIds: productionMembers }),
        },
      );
      await queryClient.invalidateQueries({ queryKey: ['discussionStages'] });
      onReload();
    } catch (err) {
      showApiError(err, tDiscussion('productionError'), {
        id: 'start-production',
      });
    } finally {
      setBusy(false);
    }
  }

  async function publishToCatalog() {
    if (!publishIssueId || !fileId) return;
    setBusy(true);
    try {
      await apiJson(`/submissions/${submissionSlug}/publish`, {
        method: 'POST',
        body: JSON.stringify({ issueId: publishIssueId, fileId }),
      });
      toast.success(t('published'));
      onReload();
      await load();
    } catch (err) {
      showApiError(err, t('publishFailed'), { id: 'copyedit-publish' });
    } finally {
      setBusy(false);
    }
  }

  async function uploadRevision(file: File) {
    if (fileExceedsUploadLimit(file)) {
      toast.error(t('fileTooLarge', { maxMb: String(MAX_UPLOAD_MB) }), {
        id: 'copyedit-file-too-large',
      });
      return;
    }
    setUploading(true);
    try {
      await apiUpload(`/submissions/${submissionSlug}/files`, file, {
        kind: 'manuscript',
      });
      toast.success(t('revisionUploaded'));
      onReload();
    } catch (err) {
      showApiError(err, t('uploadFailed'), { id: 'copyedit-upload' });
    } finally {
      setUploading(false);
    }
  }

  if (!isAuthor && !isEditor) return null;
  if (submissionStatus !== 'copyediting' && submissionStatus !== 'accepted') {
    return null;
  }

  const canPublishOverride =
    isEditor &&
    submissionStatus === 'copyediting' &&
    permissions.includes(PERMISSION_SLUGS.COPYEDIT_PUBLISH) &&
    assignments.length > 0 &&
    assignments.every((a) => a.status === 'ready_for_review');

  const notesByAssignment = new Map<string, CopyeditNoteRow[]>();
  for (const n of notes) {
    const key = n.assignmentId;
    const list = notesByAssignment.get(key) ?? [];
    list.push(n);
    notesByAssignment.set(key, list);
  }

  return (
    <section
      id="copyediting"
      className="mt-8 scroll-mt-24 rounded-xl border border-ink/10 bg-paper/50 p-6 shadow-sm"
    >
      <h2 className="font-sans text-lg font-semibold text-ink">{t('title')}</h2>

      {isEditor && submissionStatus === 'accepted' && canAssign && (
        <div className="mt-4 flex flex-wrap items-end gap-3">
          <div className="min-w-[12rem] flex-1">
            <label
              className="text-sm font-medium text-ink"
              htmlFor="copyeditor-pick"
            >
              {t('assignLabel')}
            </label>
            <SearchableSelect
              options={candidates.map((c) => ({
                value: c.id,
                label: `${c.displayName} (${c.email})`,
              }))}
              value={selectedCopyeditor}
              onValueChange={setSelectedCopyeditor}
              placeholder={t('assignPlaceholder')}
              searchPlaceholder={t('assignPlaceholder')}
              emptyText={t('assignPlaceholder')}
            />
          </div>
          <button
            type="button"
            disabled={busy || !selectedCopyeditor}
            className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
            onClick={() => void assignCopyeditor()}
          >
            {t('assignButton')}
          </button>
        </div>
      )}

      {canPublishOverride && !productionStartedAt && (
        <div className="mt-4 space-y-3 rounded-lg border border-accent/20 bg-accent/5 p-4">
          <fieldset className="space-y-1 text-sm" disabled={busy}>
            <legend className="font-medium">
              {tDiscussion('productionTeam')}
            </legend>
            {assignments.map(
              ({ copyeditor }) =>
                copyeditor && (
                  <label
                    key={copyeditor.id}
                    className="flex items-center gap-2"
                  >
                    <input
                      type="checkbox"
                      checked={productionMembers.includes(copyeditor.id)}
                      onChange={(event) => {
                        setProductionMembers(
                          event.target.checked
                            ? [...productionMembers, copyeditor.id]
                            : productionMembers.filter(
                                (id) => id !== copyeditor.id,
                              ),
                        );
                      }}
                    />
                    {copyeditor.displayName}
                  </label>
                ),
            )}
          </fieldset>
          <button
            type="button"
            disabled={busy}
            className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
            onClick={() => void startProduction()}
          >
            {tDiscussion('startProduction')}
          </button>
        </div>
      )}
      {canPublishOverride && productionStartedAt && (
        <div className="mt-4 rounded-lg border border-accent/20 bg-accent/5 p-4">
          <h3 className="font-semibold">{tDiscussion('production')}</h3>
          <p className="text-sm text-ink/70">{t('publishEditorHint')}</p>
          <label className="mt-3 block text-sm">
            {t('finalGalley')}
            <select
              className="block w-full rounded-md border p-2"
              value={fileId}
              disabled={busy}
              onChange={(e) => setFileId(e.target.value)}
            >
              <option value="">{t('selectFinalPdf')}</option>
              {files
                .filter(
                  (file) =>
                    file.kind === 'manuscript' &&
                    file.mimeType === 'application/pdf',
                )
                .map((file) => (
                  <option key={file.id} value={file.id}>
                    {file.originalName} ({file.id.slice(-8)})
                  </option>
                ))}
            </select>
          </label>
          <PublishIssuePicker
            submissionSlug={submissionSlug}
            value={publishIssueId}
            onValueChange={setPublishIssueId}
            disabled={busy}
          />
          <button
            type="button"
            disabled={busy || !publishIssueId || !fileId}
            className="mt-3 rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
            onClick={() => void publishToCatalog()}
          >
            {t('publishButton')}
          </button>
        </div>
      )}

      {isEditor && assignments.length > 0 && (
        <ul className="mt-4 space-y-2 text-sm text-ink/80">
          {assignments.map((a) => (
            <li key={a.id}>
              {a.copyeditor?.displayName ?? a.copyeditor?.email ?? a.id}
              <span className={`ms-2 ${statusPillClass(a.status)}`}>
                {t(`assignmentStatus_${a.status}` as 'assignmentStatus_active')}
              </span>
              {canAssign && submissionStatus === 'copyediting' && (
                <button
                  type="button"
                  disabled={busy}
                  className="ms-3 text-xs font-medium text-red-700 hover:underline disabled:opacity-50 dark:text-red-400"
                  onClick={() => setConfirmRemove(a)}
                >
                  {t('unassignButton')}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {isAuthor && submissionStatus === 'copyediting' && (
        <>
          {notes.length === 0 ? (
            <p className="mt-3 text-sm text-ink/65">{t('noNotesYet')}</p>
          ) : (
            <ul className="mt-4 space-y-4">
              {notes.map((n) => (
                <li
                  key={n.id}
                  className="rounded-lg border border-ink/10 bg-surface p-4"
                >
                  <p className="text-xs font-medium uppercase tracking-wide text-ink/50">
                    {t('roundLabel', { round: String(n.round) })}
                    {n.copyeditor?.displayName
                      ? ` · ${n.copyeditor.displayName}`
                      : ''}
                  </p>
                  <p className="mt-2 whitespace-pre-wrap text-sm text-ink">
                    {n.noteForAuthor}
                  </p>
                  {n.assignmentSlug &&
                    n.assignmentStatus === 'awaiting_author' && (
                      <button
                        type="button"
                        disabled={busy}
                        className="mt-3 rounded-lg bg-accent px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50"
                        onClick={() => void markReady(n.assignmentSlug!)}
                      >
                        {t('markReady')}
                      </button>
                    )}
                </li>
              ))}
            </ul>
          )}

          <div className="mt-6">
            <span className="text-sm font-medium text-ink">
              {t('uploadRevision')}
            </span>
            <FileDropZone
              accept={ACCEPT_MANUSCRIPT}
              disabled={uploading}
              uploading={uploading}
              onFile={(f) => void uploadRevision(f)}
              ariaLabel={t('uploadRevision')}
              className="mt-2"
            />
            <p className="mt-1 text-xs text-ink/55">
              {t('uploadRevisionHint')}
            </p>
          </div>
        </>
      )}

      {isEditor && submissionStatus === 'copyediting' && notes.length > 0 && (
        <ul className="mt-4 space-y-3">
          {notes.map((n) => (
            <li
              key={n.id}
              className="rounded-lg border border-ink/10 bg-surface p-3 text-sm"
            >
              <p className="text-xs text-ink/50">
                {t('roundLabel', { round: String(n.round) })}
              </p>
              <p className="mt-1 font-medium">{n.noteForAuthor}</p>
              {n.noteToEditorOnly ? (
                <p className="mt-2 text-ink/70">
                  <span className="font-medium">{t('editorOnly')}: </span>
                  {n.noteToEditorOnly}
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      )}

      <ConfirmDialog
        open={confirmRemove !== null}
        onOpenChange={(open) => {
          if (!open) setConfirmRemove(null);
        }}
        title={t('unassignConfirmTitle')}
        description={t('unassignConfirmBody', {
          name:
            confirmRemove?.copyeditor?.displayName ??
            confirmRemove?.copyeditor?.email ??
            '',
        })}
        cancelLabel={t('cancel')}
        confirmLabel={t('unassignButton')}
        onConfirm={() => {
          if (confirmRemove) void unassign(confirmRemove);
        }}
      />
    </section>
  );
}
