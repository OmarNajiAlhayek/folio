'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocale, useTranslations } from 'next-intl';
import { apiJson, apiUrl } from '@/lib/api';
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
};
type Message = {
  id: string;
  body: string;
  createdAt: string;
  author: { displayName: string } | null;
  attachments: { id: string; originalName: string }[];
  canDelete: boolean;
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
  canEdit: boolean;
  canClose: boolean;
  canDelete: boolean;
  canLeave: boolean;
};

const FIELD =
  'block w-full rounded-md border border-ink/15 bg-paper px-3 py-2 text-sm text-ink';
const FILE_LIMIT = 5 * 1024 * 1024;
const FILE_TYPES = '.pdf,.docx,.xlsx,.csv,.zip,.png,.jpg,.jpeg,.gif,.webp';

function requestedDiscussion() {
  return window.location.hash.match(/^#discussion-([a-f0-9-]+)$/i)?.[1];
}

function DiscussionForm({
  base,
  stage,
  expectedRound,
  thread,
  reply,
  onSaved,
  onCancel,
}: {
  base: string;
  stage: Stage;
  expectedRound?: number;
  thread?: Discussion;
  reply?: boolean;
  onSaved: (id: string) => void;
  onCancel?: () => void;
}) {
  const t = useTranslations('Discussions');
  const showError = useToastApiError();
  const [subject, setSubject] = useState(thread?.subject ?? '');
  const [body, setBody] = useState(
    !reply ? (thread?.messages[0]?.body ?? '') : '',
  );
  const [selected, setSelected] = useState<string[] | null>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [fileError, setFileError] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const requestId = useRef<string | null>(null);
  const candidatePath = thread
    ? `${base}/${thread.id}/candidates`
    : `${base}/candidates?stage=${stage}`;
  const candidates = useQuery({
    queryKey: ['discussionCandidates', candidatePath],
    queryFn: () => apiJson<Participant[]>(candidatePath),
    enabled: !reply,
  });
  const members = candidates.data ?? [];
  const existingIds =
    thread?.participants
      .filter((p) => members.some(({ id }) => id === p.id))
      .map(({ id }) => id) ?? [];
  const participantIds =
    selected ??
    (thread
      ? members
          .filter(
            (p) =>
              existingIds.includes(p.id) ||
              (p.isSelf && existingIds.length < 2),
          )
          .map(({ id }) => id)
      : members
          .filter((p) => p.isSelf || p.assignmentReviewer)
          .map(({ id }) => id));
  const canSend =
    !busy &&
    !fileError &&
    !!body.trim() &&
    (reply ||
      (!!subject.trim() && candidates.isSuccess && participantIds.length >= 2));

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSend) return;
    setBusy(true);
    requestId.current ??= crypto.randomUUID();
    const data = new FormData();
    data.set('body', body.trim());
    if (!thread || reply) data.set('requestId', requestId.current);
    if (!reply) {
      data.set('subject', subject.trim());
      data.set('stage', stage);
      if (!thread && expectedRound !== undefined) {
        data.set('expectedRound', String(expectedRound));
      }
      data.set('participantIds', JSON.stringify(participantIds));
    }
    for (const file of files) data.append('files', file);
    try {
      const path = thread
        ? `${base}/${thread.id}${reply ? '/messages' : ''}`
        : base;
      const saved = await apiJson<{ id: string }>(path, {
        method: thread && !reply ? 'PATCH' : 'POST',
        body: data,
      });
      setBody('');
      setFiles([]);
      requestId.current = null;
      if (fileInput.current) fileInput.current.value = '';
      onSaved(thread?.id ?? saved.id);
    } catch (error) {
      showError(error, t('saveError'), { id: 'workflow-discussion-save' });
    } finally {
      setBusy(false);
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
              onChange={(event) => {
                setSubject(event.target.value);
                requestId.current = null;
              }}
            />
          </label>
          <fieldset disabled={busy} className="space-y-2 text-sm">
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
              {members.map((p) => (
                <label key={p.id} className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={participantIds.includes(p.id)}
                    disabled={(p.isSelf || p.assignmentReviewer) && !thread}
                    onChange={(event) => {
                      setSelected(
                        event.target.checked
                          ? [...participantIds, p.id]
                          : participantIds.filter((id) => id !== p.id),
                      );
                      requestId.current = null;
                    }}
                  />
                  <span>
                    {p.displayName}
                    {p.role ? ` · ${t(p.role)}` : ''}
                  </span>
                </label>
              ))}
            </div>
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
          onChange={(event) => {
            setBody(event.target.value);
            requestId.current = null;
          }}
        />
      </label>
      <label className="block space-y-1 text-sm">
        <span>{t('attachments')}</span>
        <input
          ref={fileInput}
          className={FIELD}
          type="file"
          accept={FILE_TYPES}
          multiple
          disabled={busy}
          onChange={(event) => {
            const next = Array.from(event.target.files ?? []);
            setFileError(
              next.length > 5 || next.some((file) => file.size > FILE_LIMIT),
            );
            setFiles(next);
            requestId.current = null;
          }}
        />
      </label>
      {fileError && (
        <p role="alert" className="text-sm text-red-700 dark:text-red-400">
          {t('fileLimit')}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" loading={busy} disabled={!canSend}>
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
}: {
  base: string;
  stage: Stage;
  allowOrder?: boolean;
  round?: number;
  allowCreate?: boolean;
}) {
  const t = useTranslations('Discussions');
  const locale = useLocale();
  const client = useQueryClient();
  const showError = useToastApiError();
  const [openId, setOpenId] = useState<string>();
  const [form, setForm] = useState<'new' | 'edit'>();
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<{
    path: string;
    label: 'deleteDiscussion' | 'deleteReply' | 'leave';
  }>();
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
  const linkedThread = allRows.find((thread) => thread.id === openId);

  useEffect(() => {
    function openFromHash() {
      const id = requestedDiscussion();
      if (id) setOpenId(id);
    }
    openFromHash();
    window.addEventListener('hashchange', openFromHash);
    return () => window.removeEventListener('hashchange', openFromHash);
  }, []);

  useEffect(() => {
    if (current && current.id === requestedDiscussion()) {
      document
        .getElementById(`discussion-${current.id}`)
        ?.scrollIntoView({ block: 'center' });
    }
  }, [current]);

  useEffect(() => {
    if (
      round === undefined ||
      !linkedThread ||
      linkedThread.round === null ||
      linkedThread.round === round ||
      linkedThread.id !== requestedDiscussion()
    )
      return;
    const url = new URL(window.location.href);
    if (url.searchParams.has('reviewRound')) return;
    url.searchParams.set('reviewRound', String(linkedThread.round + 1));
    window.history.replaceState(null, '', url);
  }, [linkedThread, round]);

  function date(value: string) {
    return new Date(value).toLocaleString(locale, {
      dateStyle: 'short',
      timeStyle: 'short',
    });
  }

  function refresh(id?: string) {
    setForm(undefined);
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
        {allowCreate && !form && list.isSuccess && (
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={() => setForm('new')}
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
      {list.isSuccess && rows.length === 0 && !form && (
        <p className="text-sm text-ink/60">{t('empty')}</p>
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
                        onClick={() => {
                          setForm(undefined);
                          setOpenId(
                            thread.id === openId ? undefined : thread.id,
                          );
                        }}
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
      {form === 'new' && (
        <DiscussionForm
          base={base}
          stage={stage}
          expectedRound={round}
          onSaved={refresh}
          onCancel={() => setForm(undefined)}
        />
      )}
      {current && form !== 'new' && (
        <article
          id={`discussion-${current.id}`}
          className="space-y-4 rounded-lg border border-ink/15 p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="font-semibold">
              {current.subject || t('untitled')}
            </h4>
            <div className="flex flex-wrap gap-2">
              {current.canEdit && !form && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => setForm('edit')}
                >
                  {t('edit')}
                </Button>
              )}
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
                  onClick={() =>
                    setConfirm({
                      path: `${base}/${current.id}/participants/me`,
                      label: 'leave',
                    })
                  }
                >
                  {t('leave')}
                </Button>
              )}
              {current.canDelete && (
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={busy}
                  onClick={() =>
                    setConfirm({
                      path: `${base}/${current.id}`,
                      label: 'deleteDiscussion',
                    })
                  }
                >
                  {t('deleteDiscussion')}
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
          {form === 'edit' && (
            <DiscussionForm
              key={current.id}
              base={base}
              stage={stage}
              thread={current}
              onSaved={refresh}
              onCancel={() => setForm(undefined)}
            />
          )}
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
                  {message.canDelete && (
                    <button
                      type="button"
                      className="ms-auto text-accent underline"
                      disabled={busy}
                      onClick={() =>
                        setConfirm({
                          path: `${base}/${current.id}/messages/${message.id}`,
                          label: 'deleteReply',
                        })
                      }
                    >
                      {t('deleteReply')}
                    </button>
                  )}
                </div>
                <p className="whitespace-pre-wrap break-words">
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
                          {file.originalName}
                        </a>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ol>
          {current.canReply && !form && (
            <DiscussionForm
              key={current.id}
              base={base}
              stage={stage}
              thread={current}
              reply
              onSaved={refresh}
            />
          )}
        </article>
      )}
      {confirm && (
        <ConfirmDialog
          open
          onOpenChange={(next) => {
            if (!next) setConfirm(undefined);
          }}
          title={t(confirm.label)}
          description={t('confirmAction')}
          cancelLabel={t('cancel')}
          confirmLabel={t(confirm.label)}
          onConfirm={() => void change(confirm.path, 'DELETE')}
        />
      )}
    </div>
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
  const base = `/submissions/${encodeURIComponent(submissionSlug)}/discussions`;
  const [selected, setSelected] = useState<Stage>();
  const stages = useQuery({
    queryKey: ['discussionStages', base],
    queryFn: () => apiJson<Stage[]>(`${base}/stages`),
  });

  useEffect(() => {
    function selectFromUrl() {
      const stage = new URLSearchParams(window.location.search).get(
        'discussionStage',
      );
      if (
        stage === 'submission' ||
        stage === 'review' ||
        stage === 'copyediting' ||
        stage === 'production'
      )
        setSelected(stage);
    }
    selectFromUrl();
    window.addEventListener('hashchange', selectFromUrl);
    return () => window.removeEventListener('hashchange', selectFromUrl);
  }, []);

  const available: Stage[] =
    stages.data?.filter((item) => item !== 'review') ?? [];
  const stage =
    selected && available.includes(selected) ? selected : available.at(-1);
  if (!stage && stages.isSuccess) return null;
  return (
    <section
      aria-label={t('title')}
      className="mt-8 space-y-4 rounded-xl border border-ink/10 bg-paper/50 p-5 shadow-sm"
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
              onClick={() => setSelected(item)}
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
  const base = `/submissions/${encodeURIComponent(submissionSlug)}/discussions`;
  const stages = useQuery({
    queryKey: ['discussionStages', base],
    queryFn: () => apiJson<Stage[]>(`${base}/stages`),
  });
  if (!stages.data?.includes('review')) return null;
  return (
    <section className="rounded-xl border border-ink/10 p-4">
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
