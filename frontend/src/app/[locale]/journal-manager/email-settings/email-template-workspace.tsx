import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocale, useTranslations } from 'next-intl';
import { Code2, Mail, Maximize2, Search } from 'lucide-react';
import DOMPurify from 'dompurify';
import type { AdminEmailTemplateDraft } from '@folio/shared';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { apiJson, ApiError } from '@/lib/api';
import { cn } from '@/lib/utils';
import { useApiErrorMessages } from '@/lib/use-api-error-messages';

const templateGroups = [
  [
    'templatesReviewSection',
    [
      ['reviewer-invited', 'templateReviewerInvited'],
      ['reminder-due', 'templateReminderDue'],
    ],
  ],
  [
    'templatesWorkflowSection',
    [
      ['submission-submitted', 'templateSubmissionSubmitted'],
      ['submission-decision', 'templateSubmissionDecision'],
      ['submission-under-review', 'templateSubmissionUnderReview'],
      ['submission-published', 'templateSubmissionPublished'],
    ],
  ],
  [
    'templatesReviewEditorSection',
    [
      ['review-submitted', 'templateReviewSubmitted'],
      ['review-invitation-accepted', 'templateReviewAccepted'],
      ['review-invitation-declined', 'templateReviewDeclined'],
    ],
  ],
  ['templatesRoleSection', [['role-invitation', 'templateRoleInvitation']]],
  [
    'templatesCopyeditSection',
    [
      ['copyedit-assigned', 'templateCopyeditAssigned'],
      ['copyedit-queries-sent', 'templateCopyeditQueriesSent'],
      ['copyedit-author-ready', 'templateCopyeditAuthorReady'],
    ],
  ],
] as const;

const templateItems = templateGroups.flatMap(([, items]) => [...items]);
const fieldLabels = {
  subjectTemplate: 'subject',
  htmlBody: 'htmlBody',
  textBody: 'textBody',
} as const;
type Field = keyof typeof fieldLabels;
type BodyField = Exclude<Field, 'subjectTemplate'>;
type TemplateKey = (typeof templateItems)[number][0];
type TemplateLocale = 'en' | 'ar';
type Template = AdminEmailTemplateDraft & {
  updatedAt: string;
  availableVariables: string[];
};
type Edit = {
  base: Template;
  draft: AdminEmailTemplateDraft;
  saving?: boolean;
  error?: unknown;
  conflict?: { latest?: Template };
};
type Preview = { subject: string; html: string; text: string };

const fieldClass =
  'w-full rounded-lg border border-border bg-paper px-3 py-2.5 text-sm text-ink focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-70';
const panelClass =
  'min-w-0 rounded-xl border border-border/75 bg-surface shadow-xs';

function isDirty(draft: AdminEmailTemplateDraft, base: Template) {
  return (
    draft.subjectTemplate !== base.subjectTemplate ||
    draft.htmlBody !== base.htmlBody ||
    draft.textBody !== base.textBody
  );
}

function draftFields({
  subjectTemplate,
  htmlBody,
  textBody,
}: AdminEmailTemplateDraft) {
  return { subjectTemplate, htmlBody, textBody };
}

function useTemplateError() {
  const t = useTranslations('EmailSettings');
  const { resolve } = useApiErrorMessages();
  return (error: unknown, fallback: string) => {
    if (error instanceof ApiError) {
      switch (error.code) {
        case 'EMAIL_SERVICE_UNAVAILABLE':
          return t('serviceUnavailable');
        case 'TEMPLATE_COMPILE_ERROR':
          return t('draftSyntaxError');
        case 'TEMPLATE_UNKNOWN_VARIABLE':
          return t('draftVariableError');
      }
    }
    return resolve(error, fallback);
  };
}

export function EmailTemplateWorkspace({ active }: { active: boolean }) {
  const t = useTranslations('EmailSettings');
  const siteLocale = useLocale();
  const formatError = useTemplateError();
  const queryClient = useQueryClient();
  const [locale, setLocale] = useState<TemplateLocale>(
    siteLocale === 'ar' ? 'ar' : 'en',
  );
  const [selected, setSelected] = useState<TemplateKey>('reviewer-invited');
  const [search, setSearch] = useState('');
  const [edits, setEdits] = useState<Partial<Record<string, Edit>>>({});
  const [savedId, setSavedId] = useState<string>();
  const id = locale + ':' + selected;
  const path = '/admin/email/templates/' + selected;
  const url = path + '?locale=' + locale;
  const queryKey = ['admin-email-template', locale, selected];
  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) => apiJson<Template>(url, { signal }),
    enabled: active,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const edit = edits[id];
  const base = edit?.base ?? query.data;
  const draft = edit?.draft ?? query.data;
  const dirty = Boolean(base && draft && isDirty(draft, base));
  const hasDrafts = Object.values(edits).some(
    (item) => item && isDirty(item.draft, item.base),
  );

  useEffect(() => {
    if (!hasDrafts) return;
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = '';
    }
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [hasDrafts]);

  function updateEdit(next: Edit | undefined) {
    setEdits((current) => ({ ...current, [id]: next }));
  }

  async function loadLatest(current: Edit) {
    const pending = {
      ...current,
      error: undefined,
      saving: true,
      conflict: {},
    };
    updateEdit(pending);
    try {
      const latest = await apiJson<Template>(url);
      updateEdit({ ...pending, saving: false, conflict: { latest } });
    } catch (error) {
      updateEdit({ ...pending, error, saving: false });
    }
  }

  async function save() {
    if (!edit || edit.saving || edit.conflict || !dirty) return;
    updateEdit({ ...edit, saving: true, error: undefined });
    try {
      const saved = await apiJson<Template>(url, {
        method: 'PATCH',
        body: JSON.stringify({
          ...edit.draft,
          expectedUpdatedAt: edit.base.updatedAt,
        }),
      });
      await queryClient.cancelQueries({ queryKey, exact: true });
      queryClient.setQueryData(queryKey, saved);
      updateEdit(undefined);
      setSavedId(id);
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        await loadLatest(edit);
      } else {
        updateEdit({ ...edit, error });
      }
    }
  }

  function resolveConflict(keepDraft: boolean) {
    const latest = edit?.conflict?.latest;
    if (!latest || !edit) return;
    void queryClient.cancelQueries({ queryKey, exact: true });
    queryClient.setQueryData(queryKey, latest);
    updateEdit(
      keepDraft && isDirty(edit.draft, latest)
        ? { base: latest, draft: edit.draft }
        : undefined,
    );
  }

  if (!active) return null;

  const filter = search.trim().toLocaleLowerCase(siteLocale);
  const title = templateItems.find(([key]) => key === selected)![1];
  const groups = templateGroups
    .map(([label, items]) => ({
      label,
      items: items.filter(([, name]) =>
        (t(label) + ' ' + t(name))
          .toLocaleLowerCase(siteLocale)
          .includes(filter),
      ),
    }))
    .filter((group) => group.items.length > 0);

  return (
    <div className="grid items-start gap-4 xl:grid-cols-[15rem_minmax(0,1fr)]">
      <aside className={cn(panelClass, 'p-4')} aria-label={t('templatesTab')}>
        <div className="grid gap-3">
          <label className="grid gap-1.5 text-sm font-medium">
            {t('templateLocale')}
            <select
              className={fieldClass}
              value={locale}
              onChange={(event) =>
                setLocale(event.target.value as TemplateLocale)
              }
            >
              <option value="en" lang="en">
                English
              </option>
              <option value="ar" lang="ar">
                العربية
              </option>
            </select>
          </label>
          <label className="relative block">
            <Search
              aria-hidden
              className="absolute start-3 top-3 size-4 text-ink/55"
            />
            <span className="sr-only">{t('searchTemplates')}</span>
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={t('searchTemplates')}
              className={cn(fieldClass, 'ps-9')}
            />
          </label>
        </div>
        <div className="mt-4 max-h-60 space-y-3 overflow-y-auto pe-1 lg:max-h-[38rem]">
          {groups.length === 0 && (
            <p className="text-sm text-ink/65">{t('noTemplateMatches')}</p>
          )}
          {groups.map(({ label, items }) => (
            <div key={label}>
              <h3 className="mb-1 px-2 text-xs font-semibold text-ink/65">
                {t(label)}
              </h3>
              <ul className="space-y-0.5">
                {items.map(([key, name]) => {
                  const item = edits[locale + ':' + key];
                  const unsaved = item && isDirty(item.draft, item.base);
                  return (
                    <li key={key}>
                      <button
                        type="button"
                        aria-current={key === selected ? 'true' : undefined}
                        onClick={() => setSelected(key)}
                        className={cn(
                          'flex w-full items-center justify-between gap-2 rounded-lg px-2 py-2 text-start text-sm focus-visible:outline-2 focus-visible:outline-accent',
                          key === selected
                            ? 'bg-accent/10 font-semibold text-accent'
                            : 'text-ink hover:bg-ink/5',
                        )}
                      >
                        {t(name)}
                        {unsaved && (
                          <span
                            className="size-2 shrink-0 rounded-full bg-accent"
                            role="img"
                            aria-label={t('unsavedTemplate')}
                          />
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      </aside>

      {draft && base ? (
        <TemplateEditor
          key={id}
          title={t(title)}
          locale={locale}
          templateKey={selected}
          draft={draft}
          variables={base.availableVariables ?? []}
          dirty={dirty}
          saved={savedId === id}
          edit={edit}
          onChange={(field, value) => {
            if (savedId === id) setSavedId(undefined);
            updateEdit({
              ...edit,
              base,
              draft: { ...draftFields(draft), [field]: value },
              error: undefined,
            });
          }}
          onSave={() => void save()}
          onDiscard={() => updateEdit(undefined)}
          onRetryConflict={() => edit && void loadLatest(edit)}
          onResolveConflict={resolveConflict}
        />
      ) : (
        <div className={cn(panelClass, 'p-6')}>
          {query.isError ? (
            <div className="space-y-3">
              <p role="alert">{formatError(query.error, t('loadFailed'))}</p>
              <Button variant="secondary" onClick={() => void query.refetch()}>
                {t('retryLoad')}
              </Button>
            </div>
          ) : (
            <p role="status">{t('templatesLoading')}</p>
          )}
        </div>
      )}
    </div>
  );
}

function TemplateEditor({
  title,
  locale,
  templateKey,
  draft,
  variables,
  dirty,
  saved,
  edit,
  onChange,
  onSave,
  onDiscard,
  onRetryConflict,
  onResolveConflict,
}: {
  title: string;
  locale: TemplateLocale;
  templateKey: TemplateKey;
  draft: AdminEmailTemplateDraft;
  variables: string[];
  dirty: boolean;
  saved: boolean;
  edit?: Edit;
  onChange: (field: Field, value: string) => void;
  onSave: () => void;
  onDiscard: () => void;
  onRetryConflict: () => void;
  onResolveConflict: (keepDraft: boolean) => void;
}) {
  const t = useTranslations('EmailSettings');
  const formatError = useTemplateError();
  const [mode, setMode] = useState<BodyField>('htmlBody');
  const [discardOpen, setDiscardOpen] = useState(false);
  const subjectRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const lastField = useRef<Field>(mode);
  const direction = locale === 'ar' ? 'rtl' : 'ltr';
  const latest = edit?.conflict?.latest;

  function insertVariable(variable: string) {
    const field =
      lastField.current === 'subjectTemplate' ? 'subjectTemplate' : mode;
    const input =
      field === 'subjectTemplate' ? subjectRef.current : bodyRef.current;
    if (!input) return;
    const value = draft[field];
    const start = input.selectionStart ?? value.length;
    const end = input.selectionEnd ?? start;
    const token = '{{' + variable + '}}';
    onChange(field, value.slice(0, start) + token + value.slice(end));
    input.focus();
    requestAnimationFrame(() => {
      if (input.isConnected && document.activeElement === input) {
        input.setSelectionRange(start + token.length, start + token.length);
      }
    });
  }

  return (
    <div className="min-w-0 grid gap-4 lg:grid-cols-[minmax(0,9fr)_minmax(0,11fr)] lg:items-start">
      <section className={cn(panelClass, 'overflow-hidden')}>
        <header className="border-b border-border/75 px-4 py-4 sm:px-5">
          <div className="flex items-start gap-3">
            <Code2 aria-hidden className="mt-1 size-4 shrink-0 text-accent" />
            <div className="min-w-0">
              <h2 className="text-lg font-semibold leading-tight">{title}</h2>
              <p
                role="status"
                className={cn(
                  'mt-1 text-xs',
                  dirty ? 'text-accent' : 'text-ink/65',
                )}
              >
                {dirty
                  ? t('unsavedTemplate')
                  : saved
                    ? t('templateSaved')
                    : t('savedVersion')}
              </p>
            </div>
          </div>
        </header>
        <form
          className="grid gap-4 p-4 sm:p-5"
          onSubmit={(event) => {
            event.preventDefault();
            onSave();
          }}
        >
          <label className="grid gap-1.5 text-sm font-medium">
            {t('subject')}
            <input
              ref={subjectRef}
              lang={locale}
              dir={direction}
              className={fieldClass}
              value={draft.subjectTemplate}
              disabled={edit?.saving}
              onFocus={() => {
                lastField.current = 'subjectTemplate';
              }}
              onChange={(event) =>
                onChange('subjectTemplate', event.target.value)
              }
            />
          </label>

          <div className="grid gap-2">
            <div
              role="group"
              aria-label={t('bodyFormat')}
              className="flex flex-wrap gap-1 rounded-lg bg-ink/5 p-1"
            >
              {(['htmlBody', 'textBody'] as const).map((field) => (
                <button
                  key={field}
                  type="button"
                  aria-pressed={mode === field}
                  onClick={() => {
                    lastField.current = field;
                    setMode(field);
                  }}
                  className={cn(
                    'flex-1 rounded-md px-2 py-2 text-sm focus-visible:outline-2 focus-visible:outline-accent',
                    field === mode
                      ? 'bg-surface font-semibold text-accent shadow-xs'
                      : 'text-ink/75',
                  )}
                >
                  {t(fieldLabels[field])}
                </button>
              ))}
            </div>
            <label>
              <span className="sr-only">{t(fieldLabels[mode])}</span>
              <textarea
                key={mode}
                ref={bodyRef}
                lang={locale}
                dir={mode === 'htmlBody' ? 'ltr' : direction}
                className={cn(
                  fieldClass,
                  'min-h-64 resize-y leading-relaxed',
                  mode === 'htmlBody' && 'font-mono',
                )}
                rows={12}
                spellCheck={mode === 'textBody'}
                value={draft[mode]}
                disabled={edit?.saving}
                onFocus={() => {
                  lastField.current = mode;
                }}
                onChange={(event) => onChange(mode, event.target.value)}
              />
            </label>
          </div>

          {variables.length > 0 && (
            <fieldset disabled={edit?.saving} className="min-w-0">
              <legend className="text-sm font-semibold">
                {t('insertVariable')}
              </legend>
              <p className="mt-1 text-xs text-ink/65">
                {t('insertVariableHint')}
              </p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {variables.map((variable) => (
                  <button
                    type="button"
                    key={variable}
                    dir="ltr"
                    onClick={() => insertVariable(variable)}
                    className="max-w-full break-all rounded-md border border-border bg-paper px-2 py-1 font-mono text-xs text-ink hover:border-accent hover:text-accent focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-60"
                  >
                    {'{{' + variable + '}}'}
                  </button>
                ))}
              </div>
            </fieldset>
          )}

          {edit?.conflict && (
            <div className="grid gap-3 rounded-lg border border-accent/30 bg-accent/5 p-3 text-sm">
              <p role="status">{t('draftConflict')}</p>
              {latest ? (
                <>
                  <details open>
                    <summary className="cursor-pointer font-semibold">
                      {t('latestTemplate')}
                    </summary>
                    {(Object.keys(fieldLabels) as Field[])
                      .filter((field) => latest[field] !== draft[field])
                      .map((field) => (
                        <div key={field} className="mt-2 grid gap-2">
                          <p className="font-semibold">
                            {t(fieldLabels[field])}
                          </p>
                          {(
                            [
                              ['latestTemplate', latest],
                              ['yourDraft', draft],
                            ] as const
                          ).map(([label, source]) => (
                            <div key={label}>
                              <p className="text-xs text-ink/70">{t(label)}</p>
                              <pre
                                dir={field === 'htmlBody' ? 'ltr' : direction}
                                className="max-h-40 overflow-auto whitespace-pre-wrap break-words rounded bg-paper p-2 text-xs"
                              >
                                {source[field]}
                              </pre>
                            </div>
                          ))}
                        </div>
                      ))}
                  </details>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() => setDiscardOpen(true)}
                    >
                      {t('useLatestTemplate')}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() => onResolveConflict(true)}
                    >
                      {t('keepDraft')}
                    </Button>
                  </div>
                </>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  loading={edit.saving}
                  onClick={onRetryConflict}
                >
                  {t('loadLatestTemplate')}
                </Button>
              )}
            </div>
          )}
          {edit?.error != null && (
            <p role="alert" className="text-sm text-danger">
              {formatError(edit.error, t('saveTemplateFailed'))}
            </p>
          )}

          <div className="flex flex-wrap gap-2 border-t border-border/75 pt-4">
            <Button
              type="submit"
              disabled={!dirty || Boolean(edit?.conflict)}
              loading={edit?.saving && !edit.conflict}
            >
              {edit?.saving && !edit.conflict ? t('saving') : t('saveTemplate')}
            </Button>
            <Button
              type="button"
              variant="ghost"
              disabled={!dirty || edit?.saving || Boolean(edit?.conflict)}
              onClick={() => setDiscardOpen(true)}
            >
              {t('discardDraft')}
            </Button>
          </div>
        </form>
      </section>
      <TemplatePreview
        templateKey={templateKey}
        locale={locale}
        draft={draft}
        mode={mode}
      />
      <ConfirmDialog
        open={discardOpen}
        onOpenChange={setDiscardOpen}
        title={t('discardDraft')}
        description={t('discardDraftDescription')}
        cancelLabel={t('keepDraft')}
        confirmLabel={t('discardDraft')}
        onConfirm={() => {
          if (latest) onResolveConflict(false);
          else onDiscard();
        }}
      />
    </div>
  );
}

function isolatePreviewHtml(html: string) {
  const documentElement = DOMPurify.sanitize(html, {
    WHOLE_DOCUMENT: true,
    RETURN_DOM: true,
    USE_PROFILES: { html: true },
    FORBID_TAGS: ['base', 'meta', 'link', 'form', 'iframe', 'object', 'embed'],
    FORBID_ATTR: ['href', 'xlink:href', 'action', 'formaction', 'ping'],
  });
  if (!(documentElement instanceof HTMLElement)) return '';
  let head = documentElement.querySelector('head');
  if (!head) {
    head = documentElement.ownerDocument.createElement('head');
    documentElement.prepend(head);
  }
  const policy = documentElement.ownerDocument.createElement('meta');
  policy.httpEquiv = 'Content-Security-Policy';
  policy.content =
    "default-src 'none'; style-src 'unsafe-inline'; img-src data:";
  head.prepend(policy);
  return '<!doctype html>' + documentElement.outerHTML;
}

function TemplatePreview({
  templateKey,
  locale,
  draft,
  mode,
}: {
  templateKey: TemplateKey;
  locale: TemplateLocale;
  draft: AdminEmailTemplateDraft;
  mode: BodyField;
}) {
  const t = useTranslations('EmailSettings');
  const formatError = useTemplateError();
  const [expanded, setExpanded] = useState(false);
  const [overdue, setOverdue] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{
    request: object;
    preview?: Preview;
    error?: unknown;
  }>();
  const request = useMemo(
    () => ({
      url:
        '/admin/email/templates/' + templateKey + '/preview?locale=' + locale,
      body: JSON.stringify({
        draft: draftFields(draft),
        isOverdue: templateKey === 'reminder-due' ? overdue : undefined,
      }),
    }),
    [templateKey, locale, draft, overdue],
  );

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const preview = await apiJson<Preview>(request.url, {
          method: 'POST',
          body: request.body,
          signal: controller.signal,
        });
        if (!controller.signal.aborted) setResult({ request, preview });
      } catch (error) {
        if (!controller.signal.aborted) setResult({ request, error });
      }
    }, 650);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [request, attempt]);

  const current = result?.request === request ? result : undefined;
  const html = current?.preview?.html;
  const srcDoc = useMemo(
    () => (html === undefined ? undefined : isolatePreviewHtml(html)),
    [html],
  );
  const direction = locale === 'ar' ? 'rtl' : 'ltr';
  const message = current?.preview && (
    <>
      <div className="max-h-28 shrink-0 overflow-auto border-b border-border/75 px-4 py-3 sm:px-5">
        <p className="text-xs font-medium text-ink/65">{t('previewSubject')}</p>
        <p
          dir={direction}
          lang={locale}
          className="mt-1 break-words text-sm font-semibold"
        >
          {current.preview.subject || t('emptyPreviewSubject')}
        </p>
      </div>
      {mode === 'htmlBody' ? (
        <iframe
          className="block min-h-0 w-full flex-1 border-0 bg-white"
          sandbox=""
          srcDoc={srcDoc}
          title={t('htmlPreviewTitle')}
        />
      ) : (
        <pre
          dir={direction}
          lang={locale}
          className="min-h-0 flex-1 overflow-auto whitespace-pre-wrap break-words p-4 text-sm leading-relaxed sm:p-5"
        >
          {current.preview.text}
        </pre>
      )}
    </>
  );
  return (
    <Dialog open={expanded} onOpenChange={setExpanded}>
      <section className={cn(panelClass, 'overflow-hidden')}>
        <header className="border-b border-border/75 px-4 py-4 sm:px-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <Mail aria-hidden className="mt-1 size-4 shrink-0 text-accent" />
              <div className="min-w-0">
                <h2 className="text-lg font-semibold leading-tight">
                  {t('livePreview')}
                </h2>
                <p className="mt-1 text-xs text-ink/65">
                  {t('sampleDataPreview')}
                </p>
              </div>
            </div>
            <DialogTrigger asChild>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={!message}
              >
                <Maximize2 aria-hidden className="me-1.5 size-3.5" />
                {t('expandPreview')}
              </Button>
            </DialogTrigger>
          </div>
          {templateKey === 'reminder-due' && (
            <label className="mt-3 grid gap-1.5 text-sm font-medium">
              {t('reminderScenario')}
              <select
                className={fieldClass}
                value={overdue ? 'overdue' : 'due-soon'}
                onChange={(event) =>
                  setOverdue(event.target.value === 'overdue')
                }
              >
                <option value="due-soon">{t('reminderDueSoon')}</option>
                <option value="overdue">{t('reminderOverdue')}</option>
              </select>
            </label>
          )}
        </header>
        <div aria-busy={!current} className="min-h-72">
          {!current ? (
            <p role="status" className="px-5 py-4 text-sm text-ink/65">
              {t('previewing')}
            </p>
          ) : message ? (
            <div className="flex h-[clamp(34rem,65dvh,44rem)] flex-col">
              {!expanded && message}
            </div>
          ) : (
            <div className="grid justify-items-start gap-3 p-5">
              <p role="alert" className="text-sm text-danger">
                {formatError(current.error, t('previewFailed'))}
              </p>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => {
                  setResult(undefined);
                  setAttempt((value) => value + 1);
                }}
              >
                {t('retryLoad')}
              </Button>
            </div>
          )}
        </div>
      </section>
      <DialogContent className="flex h-dvh w-full max-w-none flex-col gap-0 overflow-hidden rounded-none p-0 sm:h-[90dvh] sm:w-[calc(100%_-_2rem)] sm:max-w-5xl sm:rounded-2xl">
        <header className="flex shrink-0 items-start justify-between gap-3 border-b border-border/75 px-4 py-3 sm:px-5">
          <div>
            <DialogTitle>{t('livePreview')}</DialogTitle>
            <DialogDescription className="sr-only">
              {t('sampleDataPreview')}
            </DialogDescription>
          </div>
          <DialogClose asChild>
            <Button type="button" variant="secondary" size="sm">
              {t('closePreview')}
            </Button>
          </DialogClose>
        </header>
        <div className="flex min-h-0 flex-1 flex-col">{message}</div>
      </DialogContent>
    </Dialog>
  );
}
