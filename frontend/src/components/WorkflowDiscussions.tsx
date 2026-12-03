'use client';

import {
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocale, useTranslations } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import { apiJson, apiUrl } from '@/lib/api';
import { browserUuid } from '@/lib/browser-uuid';
import { useToastApiError } from '@/lib/use-toast-api-error';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';

type Stage = 'submission' | 'review' | 'copyediting' | 'production';
type Participant = {
  id: string;
  displayName: string;
  role?: 'editor' | 'author' | 'reviewer' | 'assistant';
  isSelf: boolean;
  assignmentReviewer: boolean;
  incompatibleParticipantIds?: string[];
};
type Message = {
  id: string;
  body: string;
  createdAt: string;
  author: { displayName: string } | null;
  attachments: { id: string; originalName: string }[];
};
type Discussion = {
  id: string;
  subject: string;
  createdAt: string;
  closed: boolean;
  round: number | null;
  participants: Participant[];
  messages: Message[];
  canReply: boolean;
  replyReopensDiscussion?: boolean;
  canClose: boolean;
  canLeave: boolean;
};

const FIELD =
  'block w-full rounded-md border border-ink/15 bg-paper px-3 py-2 text-sm text-ink';
const FILE_LIMIT = 5 * 1024 * 1024;
const FILE_TYPES = '.pdf,.docx,.xlsx,.csv,.zip,.png,.jpg,.jpeg,.gif,.webp';

type DiscussionDraft = {
  subject: string;
  body: string;
  selected: string[];
  files: File[];
  requestId: string | null;
  busy: boolean;
};

const EMPTY_DRAFT: DiscussionDraft = {
  subject: '',
  body: '',
  selected: [],
  files: [],
  requestId: null,
  busy: false,
};

const DiscussionDraftsContext = createContext<{
  drafts: Record<string, DiscussionDraft>;
  update: (key: string, patch: Partial<DiscussionDraft> | null) => void;
} | null>(null);

export function DiscussionDraftProvider({ children }: { children: ReactNode }) {
  const [drafts, setDrafts] = useState<Record<string, DiscussionDraft>>({});
  return (
    <DiscussionDraftsContext.Provider
      value={{
        drafts,
        update: (key, patch) => {
          setDrafts((current) => {
            if (patch) {
              return {
                ...current,
                [key]: { ...(current[key] ?? EMPTY_DRAFT), ...patch },
              };
            }
            const next = { ...current };
            delete next[key];
            return next;
          });
        },
      }}
    >
      {children}
    </DiscussionDraftsContext.Provider>
  );
}

function requestedDiscussion() {
  return window.location.hash.match(/^#discussion-([a-f0-9-]+)$/i)?.[1];
}

function DiscussionForm({
  base,
  stage,
  expectedRound,
  discussionId,
  closedReplyHint,
  onSaved,
  onCancel,
}: {
  base: string;
  stage: Stage;
  expectedRound?: number;
  discussionId?: string;
  closedReplyHint?: string;
  onSaved: (id: string) => void;
  onCancel?: () => void;
}) {
  const t = useTranslations('Discussions');
  const showError = useToastApiError();
  const reply = discussionId !== undefined;
  const drafts = useContext(DiscussionDraftsContext);
  if (!drafts) throw new Error('Discussion forms require a draft provider');
  const draftKey = discussionId ?? `${base}:${stage}:${expectedRound ?? ''}`;
  const { subject, body, selected, files, requestId, busy } =
    drafts.drafts[draftKey] ?? EMPTY_DRAFT;
  const formId = useId();
  const candidatePath = `${base}/candidates?stage=${stage}`;
  const candidates = useQuery({
    queryKey: ['discussionCandidates', candidatePath],
    queryFn: () => apiJson<Participant[]>(candidatePath),
    enabled: !reply,
  });
  const members = candidates.data ?? [];
  const participantIds = members
    .filter((p) => p.isSelf || p.assignmentReviewer || selected.includes(p.id))
    .map(({ id }) => id);
  const conflicts = (p: Participant) =>
    p.incompatibleParticipantIds?.some((id) => participantIds.includes(id)) ??
    false;
  const incompatibleSelection = members.some(
    (p) => participantIds.includes(p.id) && conflicts(p),
  );
  const recipients = members.filter(
    (p) => !p.isSelf && participantIds.includes(p.id),
  );
  const fileError =
    files.length > 5 || files.some((file) => file.size > FILE_LIMIT);
  const canSend =
    !busy &&
    !fileError &&
    !!body.trim() &&
    (reply ||
      (!!subject.trim() &&
        candidates.isSuccess &&
        recipients.length > 0 &&
        !incompatibleSelection));

  function edit(patch: Partial<DiscussionDraft>) {
    drafts?.update(draftKey, { ...patch, requestId: null });
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSend) return;
    const idempotencyKey = requestId ?? browserUuid();
    drafts?.update(draftKey, { busy: true, requestId: idempotencyKey });
    const data = new FormData();
    data.set('body', body.trim());
    data.set('requestId', idempotencyKey);
    if (!reply) {
      data.set('subject', subject.trim());
      data.set('stage', stage);
      if (expectedRound !== undefined) {
        data.set('expectedRound', String(expectedRound));
      }
      data.set('participantIds', JSON.stringify(participantIds));
    }
    for (const file of files) data.append('files', file);
    try {
      const path = reply ? `${base}/${discussionId}/messages` : base;
      const saved = await apiJson<{ id: string }>(path, {
        method: 'POST',
        body: data,
      });
      drafts?.update(draftKey, null);
      onSaved(discussionId ?? saved.id);
    } catch (error) {
      drafts?.update(draftKey, { busy: false });
      showError(error, t('saveError'), { id: 'workflow-discussion-save' });
    }
  }

  return (
    <form
      onSubmit={(event) => void submit(event)}
      className="space-y-3 rounded-lg border border-ink/10 p-4"
    >
      {!reply && (
        <>
          <label className="block space-y-1 text-sm font-medium">
            <span>{t('subject')}</span>
            <input
              className={FIELD}
              value={subject}
              maxLength={500}
              required
              disabled={busy}
              onChange={(event) => edit({ subject: event.target.value })}
            />
          </label>
          <fieldset
            disabled={busy}
            className="space-y-2 text-sm"
            aria-describedby={`${formId}-visibility`}
          >
            <legend className="font-medium">{t('participants')}</legend>
            {candidates.isPending && <Spinner className="size-4" />}
            {candidates.isError && (
              <button
                type="button"
                className="text-accent underline"
                onClick={() => void candidates.refetch()}
              >
                {t('retry')}
              </button>
            )}
            {candidates.isSuccess &&
              members.filter((p) => !p.isSelf).length === 0 && (
                <p>{t('noCandidates')}</p>
              )}
            <div className="max-h-44 space-y-1 overflow-y-auto">
              {members.map((p) => {
                const checked = participantIds.includes(p.id);
                const conflict = conflicts(p);
                return (
                  <div key={p.id}>
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={
                          p.isSelf ||
                          p.assignmentReviewer ||
                          (!checked && conflict)
                        }
                        aria-describedby={
                          conflict ? `${formId}-${p.id}-conflict` : undefined
                        }
                        onChange={(event) =>
                          edit({
                            selected: event.target.checked
                              ? [...selected, p.id]
                              : selected.filter((id) => id !== p.id),
                          })
                        }
                      />
                      <span>
                        <bdi>{p.displayName}</bdi>
                        {p.role ? ` · ${t(p.role)}` : ''}
                      </span>
                    </label>
                    {conflict && (
                      <p
                        id={`${formId}-${p.id}-conflict`}
                        className="ms-6 text-xs text-ink/75"
                      >
                        {t('anonymousSelectionConflict')}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
            <p id={`${formId}-visibility`} className="text-ink/75">
              {t('editorialVisibility')}
            </p>
          </fieldset>
        </>
      )}
      <label className="block space-y-1 text-sm font-medium">
        <span>{t(reply ? 'reply' : 'message')}</span>
        <textarea
          className={FIELD}
          rows={reply ? 3 : 5}
          value={body}
          maxLength={50_000}
          required
          disabled={busy}
          dir="auto"
          onChange={(event) => edit({ body: event.target.value })}
        />
      </label>
      <label className="block space-y-1 text-sm">
        <span>{t('attachments')}</span>
        <input
          className={FIELD}
          type="file"
          accept={FILE_TYPES}
          multiple
          disabled={busy}
          aria-describedby={`${formId}-file-limit`}
          onChange={(event) => {
            edit({
              files: [...files, ...Array.from(event.target.files ?? [])],
            });
            event.target.value = '';
          }}
        />
      </label>
      <p
        id={`${formId}-file-limit`}
        role={fileError ? 'alert' : undefined}
        className={
          fileError
            ? 'text-sm text-red-700 dark:text-red-400'
            : 'text-sm text-ink/75'
        }
      >
        {t('fileLimit')}
      </p>
      {files.length > 0 && (
        <ul className="space-y-1 text-sm">
          {files.map((file, index) => (
            <li
              key={`${index}-${file.name}`}
              className="flex flex-wrap items-baseline gap-2"
            >
              <bdi className="break-all">{file.name}</bdi>
              <button
                type="button"
                className="text-accent underline"
                disabled={busy}
                aria-label={t('removeAttachment', { name: file.name })}
                onClick={() =>
                  edit({ files: files.filter((_, i) => i !== index) })
                }
              >
                {t('removeFile')}
              </button>
            </li>
          ))}
        </ul>
      )}
      {!reply && candidates.isSuccess && (
        <div className="text-sm" aria-live="polite">
          <p className="font-medium">{t('notificationRecipients')}</p>
          {recipients.length > 0 ? (
            <ul className="flex flex-wrap gap-x-3 gap-y-1">
              {recipients.map((p) => (
                <li key={p.id}>
                  <bdi>{p.displayName}</bdi>
                </li>
              ))}
            </ul>
          ) : (
            <p>{t('selectRecipient')}</p>
          )}
        </div>
      )}
      {closedReplyHint && (
        <p id={`${formId}-closed`} className="text-sm">
          {closedReplyHint}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          type="submit"
          size="sm"
          loading={busy}
          disabled={!canSend}
          aria-describedby={closedReplyHint ? `${formId}-closed` : undefined}
        >
          {t(reply ? 'send' : 'save')}
        </Button>
        {onCancel && (
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={busy}
            onClick={onCancel}
          >
            {t('cancel')}
          </Button>
        )}
        {(subject || body || selected.length > 0 || files.length > 0) && (
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={busy}
            onClick={() => drafts.update(draftKey, null)}
          >
            {t('discardDraft')}
          </Button>
        )}
      </div>
    </form>
  );
}

export function DiscussionPanel({
  base,
  stage,
  allowOrder = false,
  round,
  allowCreate = true,
  followLinks = true,
}: {
  base: string;
  stage: Stage;
  allowOrder?: boolean;
  round?: number;
  allowCreate?: boolean;
  followLinks?: boolean;
}) {
  const t = useTranslations('Discussions');
  const locale = useLocale();
  const client = useQueryClient();
  const showError = useToastApiError();
  const searchParams = useSearchParams();
  const [openId, setOpenId] = useState<string>();
  const [linkedId, setLinkedId] = useState<string>();
  const linkedHeading = useRef<HTMLHeadingElement>(null);
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [leaveId, setLeaveId] = useState<string>();
  const list = useQuery({
    queryKey: ['workflowDiscussions', base, stage],
    queryFn: () => apiJson<Discussion[]>(`${base}?stage=${stage}`),
  });
  const allRows = list.data ?? [];
  const rows =
    round === undefined
      ? allRows
      : allRows.filter((thread) => thread.round === round);
  const current = rows.find((thread) => thread.id === openId);
  const linkedThread = allRows.find((thread) => thread.id === linkedId);
  const linkedStage = searchParams.get('discussionStage');
  const followsThisLink =
    followLinks && (!linkedStage || linkedStage === stage);

  useEffect(() => {
    function openFromHash() {
      const id = followsThisLink ? requestedDiscussion() : undefined;
      setLinkedId(id);
      if (id) {
        setOpenId(id);
        setCreating(false);
      }
    }
    openFromHash();
    window.addEventListener('hashchange', openFromHash);
    return () => window.removeEventListener('hashchange', openFromHash);
  }, [followsThisLink]);

  const linkedHeadingId =
    linkedId && current?.id === linkedId ? linkedId : undefined;
  useEffect(() => {
    if (linkedHeadingId) {
      linkedHeading.current?.focus({ preventScroll: true });
      linkedHeading.current?.scrollIntoView({ block: 'center' });
    }
  }, [linkedHeadingId]);

  useEffect(() => {
    if (
      round === undefined ||
      !linkedThread ||
      linkedThread.round === null ||
      linkedThread.round === round
    )
      return;
    const url = new URL(window.location.href);
    url.searchParams.set('reviewRound', String(linkedThread.round + 1));
    window.history.replaceState(null, '', url);
  }, [linkedThread, round]);

  function selectDiscussion(id: string) {
    if (linkedId) {
      const url = new URL(window.location.href);
      url.hash = '';
      window.history.replaceState(null, '', url);
      setLinkedId(undefined);
    }
    setCreating(false);
    setOpenId(id === openId ? undefined : id);
  }

  function date(value: string) {
    return new Date(value).toLocaleString(locale, {
      dateStyle: 'short',
      timeStyle: 'short',
    });
  }

  function refresh(id?: string) {
    setCreating(false);
    if (id) setOpenId(id);
    void client.invalidateQueries({ queryKey: ['workflowDiscussions'] });
    void client.invalidateQueries({ queryKey: ['discussionCandidates'] });
  }

  async function change(
    path: string,
    method: 'PATCH' | 'DELETE',
    body?: object,
  ) {
    setBusy(true);
    try {
      await apiJson(path, { method, body: body && JSON.stringify(body) });
      refresh();
    } catch (error) {
      showError(error, t('saveError'), { id: 'workflow-discussion-action' });
    } finally {
      setBusy(false);
    }
  }

  function move(index: number, offset: number) {
    const ids = allRows.map(({ id }) => id);
    const from = ids.indexOf(rows[index].id);
    const to = ids.indexOf(rows[index + offset].id);
    [ids[from], ids[to]] = [ids[to], ids[from]];
    void change(`${base}/order`, 'PATCH', { stage, ids });
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-base font-semibold">{t(stage)}</h3>
        {allowCreate && !creating && list.isSuccess && (
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={() => setCreating(true)}
          >
            {t('add')}
          </Button>
        )}
      </div>
      {list.isPending && <Spinner className="size-5" />}
      {list.isError && (
        <p role="alert" className="text-sm">
          {t('loadError')}{' '}
          <button
            type="button"
            className="text-accent underline"
            onClick={() => void list.refetch()}
          >
            {t('retry')}
          </button>
        </p>
      )}
      {list.isSuccess && rows.length === 0 && !creating && (
        <p className="text-sm text-ink/60">{t('empty')}</p>
      )}
      {followsThisLink &&
        linkedStage &&
        linkedId &&
        list.isSuccess &&
        !linkedThread && (
          <p
            role="status"
            className="rounded-md border border-ink/15 p-3 text-sm"
          >
            {t('linkedDiscussionUnavailable')}
          </p>
        )}
      {rows.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-start text-sm">
            <thead className="border-b border-ink/15 text-ink/65">
              <tr>
                {(
                  ['subject', 'from', 'lastReply', 'replies', 'status'] as const
                ).map((field) => (
                  <th
                    key={field}
                    scope="col"
                    className="p-2 text-start font-medium"
                  >
                    {t(field)}
                  </th>
                ))}
                {allowOrder && rows.length > 1 && (
                  <th scope="col" className="p-2 text-start font-medium">
                    {t('order')}
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {rows.map((thread, index) => {
                const first = thread.messages[0];
                const last = thread.messages.at(-1);
                return (
                  <tr key={thread.id} className="border-b border-ink/10">
                    <td className="p-2">
                      <button
                        type="button"
                        className="text-start font-semibold text-accent hover:underline"
                        aria-expanded={thread.id === openId}
                        onClick={() => selectDiscussion(thread.id)}
                      >
                        {thread.subject || t('untitled')}
                      </button>
                      {round === undefined &&
                        allowOrder &&
                        thread.round !== null && (
                          <span className="block text-xs text-ink/65">
                            {t('round', { round: thread.round + 1 })}
                          </span>
                        )}
                    </td>
                    <td className="p-2">{first?.author?.displayName ?? '—'}</td>
                    <td className="p-2 whitespace-nowrap">
                      {last && thread.messages.length > 1
                        ? date(last.createdAt)
                        : '—'}
                    </td>
                    <td className="p-2">
                      {Math.max(0, thread.messages.length - 1)}
                    </td>
                    <td className="p-2">
                      {t(thread.closed ? 'closed' : 'open')}
                    </td>
                    {allowOrder && rows.length > 1 && (
                      <td className="p-2 whitespace-nowrap">
                        <button
                          type="button"
                          className="px-1 text-accent disabled:opacity-30"
                          aria-label={t('moveUp')}
                          disabled={busy || index === 0}
                          onClick={() => move(index, -1)}
                        >
                          ↑
                        </button>
                        <button
                          type="button"
                          className="px-1 text-accent disabled:opacity-30"
                          aria-label={t('moveDown')}
                          disabled={busy || index === rows.length - 1}
                          onClick={() => move(index, 1)}
                        >
                          ↓
                        </button>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {creating && (
        <DiscussionForm
          base={base}
          stage={stage}
          expectedRound={round}
          onSaved={refresh}
          onCancel={() => setCreating(false)}
        />
      )}
      {current && !creating && (
        <article
          id={followLinks ? `discussion-${current.id}` : undefined}
          className="space-y-4 rounded-lg border border-ink/15 p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 ref={linkedHeading} tabIndex={-1} className="font-semibold">
                {current.subject || t('untitled')}
              </h4>
              <p className="text-sm text-ink/75">
                {t(current.closed ? 'closed' : 'open')}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {current.canClose && (
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={busy}
                  onClick={() =>
                    void change(`${base}/${current.id}/status`, 'PATCH', {
                      closed: !current.closed,
                    })
                  }
                >
                  {t(current.closed ? 'reopen' : 'close')}
                </Button>
              )}
              {current.canLeave && (
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={busy}
                  onClick={() => setLeaveId(current.id)}
                >
                  {t('leave')}
                </Button>
              )}
            </div>
          </div>
          <div className="text-sm">
            <span className="font-medium">{t('participants')}</span>
            <ul className="mt-1 flex flex-wrap gap-2">
              {current.participants.map((p) => (
                <li key={p.id} className="rounded-full bg-ink/5 px-2 py-1">
                  {p.displayName}
                </li>
              ))}
            </ul>
          </div>
          <ol className="space-y-2">
            {current.messages.map((message) => (
              <li
                key={message.id}
                className="space-y-2 rounded-lg bg-ink/5 p-3 text-sm"
              >
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink/65">
                  <span className="font-semibold">
                    {message.author?.displayName ?? '—'}
                  </span>
                  <time dateTime={message.createdAt}>
                    {date(message.createdAt)}
                  </time>
                </div>
                <p dir="auto" className="whitespace-pre-wrap break-words">
                  {message.body}
                </p>
                {message.attachments.length > 0 && (
                  <ul className="space-y-1">
                    {message.attachments.map((file) => (
                      <li key={file.id}>
                        <a
                          className="text-accent underline"
                          href={apiUrl(
                            `${base}/${current.id}/attachments/${file.id}`,
                          )}
                        >
                          <bdi className="break-all">{file.originalName}</bdi>
                        </a>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ol>
          {current.canReply && (
            <DiscussionForm
              key={current.id}
              base={base}
              stage={stage}
              discussionId={current.id}
              closedReplyHint={
                current.closed && current.replyReopensDiscussion !== undefined
                  ? t(
                      current.replyReopensDiscussion
                        ? 'replyReopens'
                        : 'replyKeepsClosed',
                    )
                  : undefined
              }
              onSaved={() => refresh()}
            />
          )}
        </article>
      )}
      {leaveId && (
        <ConfirmDialog
          open
          onOpenChange={(next) => {
            if (!next) setLeaveId(undefined);
          }}
          title={t('leave')}
          description={t('confirmAction')}
          cancelLabel={t('cancel')}
          confirmLabel={t('leave')}
          onConfirm={() =>
            void change(`${base}/${leaveId}/participants/me`, 'DELETE')
          }
        />
      )}
    </div>
  );
}

function useDiscussionStages(submissionSlug: string) {
  const base = `/submissions/${encodeURIComponent(submissionSlug)}/discussions`;
  const stages = useQuery({
    queryKey: ['discussionStages', base],
    queryFn: () => apiJson<Stage[]>(`${base}/stages`),
  });
  return { base, stages };
}

export function DiscussionNavigation({
  submissionSlug,
  includeReview,
}: {
  submissionSlug: string;
  includeReview: boolean;
}) {
  const t = useTranslations('Discussions');
  const searchParams = useSearchParams();
  const { stages } = useDiscussionStages(submissionSlug);
  const available =
    stages.data?.filter((stage) => stage !== 'review' || includeReview) ?? [];
  if (!available.length) return null;
  return (
    <nav
      aria-label={t('title')}
      className="my-4 flex flex-wrap items-baseline gap-x-4 gap-y-2 text-sm"
    >
      <span className="font-semibold">{t('title')}</span>
      {available.map((stage) => {
        const anchor =
          stage === 'review' ? 'review-discussions' : 'workflow-discussions';
        const params = new URLSearchParams(searchParams.toString());
        params.set('discussionStage', stage);
        const href = `?${params.toString()}#${anchor}`;
        return (
          <a
            key={stage}
            href={href}
            className="text-accent underline underline-offset-2"
            onClick={(event) => {
              if (
                event.metaKey ||
                event.ctrlKey ||
                event.shiftKey ||
                event.altKey
              )
                return;
              event.preventDefault();
              window.history.pushState(null, '', href);
              window.dispatchEvent(new HashChangeEvent('hashchange'));
              const target = document.getElementById(anchor);
              target?.focus({ preventScroll: true });
              target?.scrollIntoView();
            }}
          >
            {t(stage)}
          </a>
        );
      })}
    </nav>
  );
}

export function WorkflowDiscussions({
  submissionSlug,
  allowOrder,
}: {
  submissionSlug: string;
  allowOrder: boolean;
}) {
  const t = useTranslations('Discussions');
  const searchParams = useSearchParams();
  const { base, stages } = useDiscussionStages(submissionSlug);
  const selected = searchParams.get('discussionStage');

  const available: Stage[] =
    stages.data?.filter((item) => item !== 'review') ?? [];
  const stage =
    available.find((option) => option === selected) ?? available.at(-1);
  if (!stage && stages.isSuccess) return null;
  return (
    <section
      id="workflow-discussions"
      tabIndex={-1}
      aria-label={t('title')}
      className="mt-8 scroll-mt-24 space-y-4 rounded-xl border border-ink/10 bg-paper/50 p-5 shadow-sm"
    >
      <h2 className="text-lg font-semibold">{t('title')}</h2>
      {stages.isPending && <Spinner className="size-5" />}
      {stages.isError && (
        <button
          type="button"
          className="text-accent underline"
          onClick={() => void stages.refetch()}
        >
          {t('retry')}
        </button>
      )}
      {available.length > 1 && (
        <div className="flex flex-wrap gap-2">
          {available.map((item) => (
            <Button
              key={item}
              type="button"
              size="sm"
              variant={stage === item ? 'primary' : 'secondary'}
              aria-pressed={stage === item}
              onClick={() => {
                if (item === stage) return;
                const url = new URL(window.location.href);
                url.searchParams.set('discussionStage', item);
                if (requestedDiscussion()) url.hash = '';
                window.history.pushState(null, '', url);
              }}
            >
              {t(item)}
            </Button>
          ))}
        </div>
      )}
      {stage && (
        <DiscussionPanel
          key={stage}
          base={base}
          stage={stage}
          allowOrder={allowOrder}
        />
      )}
    </section>
  );
}

export function ReviewRoundDiscussions({
  submissionSlug,
  round,
  allowCreate,
  allowOrder,
}: {
  submissionSlug: string;
  round: number;
  allowCreate: boolean;
  allowOrder: boolean;
}) {
  const t = useTranslations('Discussions');
  const searchParams = useSearchParams();
  const { base, stages } = useDiscussionStages(submissionSlug);
  const linkedStage = searchParams.get('discussionStage') === 'review';
  if (!stages.data?.includes('review')) {
    return stages.isSuccess && linkedStage ? (
      <p role="status">{t('linkedDiscussionUnavailable')}</p>
    ) : null;
  }
  return (
    <section
      id="review-discussions"
      tabIndex={-1}
      className="scroll-mt-24 rounded-xl border border-ink/10 p-4"
    >
      <DiscussionPanel
        base={base}
        stage="review"
        round={round}
        allowOrder={allowOrder}
        allowCreate={allowCreate}
      />
    </section>
  );
}
