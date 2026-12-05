'use client';

import { useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { useForm, useWatch } from 'react-hook-form';
import { getPathname, Link } from '@/i18n/navigation';
import { apiJson } from '@/lib/api';
import { isValidOrcidId } from '@/lib/orcid';
import { queryKeys } from '@/lib/query-keys';
import { useMe } from '@/lib/queries/auth';
import { useToastApiError } from '@/lib/use-toast-api-error';
import { PAGE_SHELL } from '@/lib/page-shell';
import type { ResearcherPublicationOptions } from '@/lib/profile-types';
import {
  researcherPublicationTitle,
  ResearcherProfileView,
} from '@/components/researcher-profile-view';
import { Button } from '@/components/ui/button';
import { FormField } from '@/components/ui/form-field';
import { Spinner } from '@/components/ui/spinner';

type ProfileForm = {
  displayName: string;
  affiliation: string;
  bio: string;
  orcid: string;
  reviewKeywords: string;
  profilePublic: boolean;
  featuredPublicationIds: string[];
  reviewerProfilePublic: boolean;
  publicReviewAreas: string;
};

const fieldClass =
  'w-full rounded-xl border border-ink/15 bg-paper/60 px-3 py-2.5 text-sm text-ink outline-hidden transition focus:border-accent focus:ring-2 focus:ring-accent/15 dark:border-white/15';

export default function ResearcherProfilePage() {
  const t = useTranslations('ResearcherProfile');
  const locale = useLocale();
  const queryClient = useQueryClient();
  const meQuery = useMe();
  const me = meQuery.data;
  const showApiError = useToastApiError();
  const [preview, setPreview] = useState(false);
  const {
    register,
    handleSubmit,
    reset,
    setValue,
    control,
    formState: { dirtyFields, errors, isSubmitting },
  } = useForm<ProfileForm>({
    defaultValues: {
      displayName: '',
      affiliation: '',
      bio: '',
      orcid: '',
      reviewKeywords: '',
      profilePublic: false,
      featuredPublicationIds: [],
      reviewerProfilePublic: false,
      publicReviewAreas: '',
    },
  });

  useEffect(() => {
    if (!me) return;
    reset({
      displayName: me.displayName,
      affiliation: me.affiliation ?? '',
      bio: me.bio ?? '',
      orcid: me.orcid ?? '',
      reviewKeywords: me.reviewKeywords ?? '',
      profilePublic: me.profilePublic,
      featuredPublicationIds: me.featuredPublicationIds ?? [],
      reviewerProfilePublic: me.reviewerProfilePublic ?? false,
      publicReviewAreas: me.publicReviewAreas ?? '',
    });
  }, [me, reset]);

  const [
    displayName,
    affiliation,
    bio,
    orcid,
    reviewKeywords,
    profilePublic,
    selectedIds,
    reviewerProfilePublic,
    publicReviewAreas,
  ] = useWatch({
    control,
    name: [
      'displayName',
      'affiliation',
      'bio',
      'orcid',
      'reviewKeywords',
      'profilePublic',
      'featuredPublicationIds',
      'reviewerProfilePublic',
      'publicReviewAreas',
    ],
  });
  const publicationKey = ['researcher-profile-publications', me?.id];
  const publicationsQuery = useInfiniteQuery({
    queryKey: publicationKey,
    enabled: !!me && (profilePublic || preview),
    initialPageParam: 1,
    queryFn: ({ pageParam, signal }) =>
      apiJson<ResearcherPublicationOptions>(
        `/auth/me/researcher-profile/publications?page=${pageParam}`,
        { signal },
      ),
    getNextPageParam: (last, pages) =>
      last.hasMore ? pages.length + 1 : undefined,
  });
  const pages = publicationsQuery.data?.pages ?? [];
  const firstPage = pages[0];
  const options = [
    ...new Map(
      [
        ...(firstPage?.featured ?? []),
        ...pages.flatMap(({ items }) => items),
      ].map((item) => [item.id, item]),
    ).values(),
  ];
  const byId = new Map(options.map((item) => [item.id, item]));
  const featured = selectedIds.flatMap((id) => {
    const item = byId.get(id);
    return item ? [item] : [];
  });
  const hasUnavailableFeatured =
    !!firstPage && featured.length !== selectedIds.length;
  const previewLimit = firstPage?.pageSize ?? 50;
  const previewPublications = pages
    .flatMap(({ items }) => items)
    .filter((item) => !selectedIds.includes(item.id))
    .slice(0, previewLimit);
  const needsMoreForPreview =
    preview &&
    publicationsQuery.hasNextPage &&
    previewPublications.length < previewLimit;
  const { fetchNextPage, isFetchingNextPage, isFetchNextPageError } =
    publicationsQuery;

  useEffect(() => {
    if (needsMoreForPreview && !isFetchingNextPage && !isFetchNextPageError) {
      void fetchNextPage();
    }
  }, [
    fetchNextPage,
    isFetchingNextPage,
    isFetchNextPageError,
    needsMoreForPreview,
  ]);

  async function onSubmit(data: ProfileForm) {
    try {
      await apiJson('/auth/me/researcher-profile', {
        method: 'PATCH',
        body: JSON.stringify({
          displayName: data.displayName.trim(),
          affiliation: data.affiliation.trim() || null,
          bio: data.bio.trim() || null,
          orcid: data.orcid.trim().toUpperCase(),
          reviewKeywords: data.reviewKeywords.trim() || null,
          profilePublic: data.profilePublic,
          featuredPublicationIds: dirtyFields.featuredPublicationIds
            ? data.featuredPublicationIds
            : undefined,
          reviewerProfilePublic: data.reviewerProfilePublic,
          publicReviewAreas: data.publicReviewAreas.trim() || null,
        }),
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.me }),
        queryClient.invalidateQueries({ queryKey: publicationKey }),
      ]);
      toast.success(t('saveSuccess'));
    } catch (error) {
      showApiError(error, t('saveFailed'));
    }
  }

  if (meQuery.isLoading || !me) {
    return (
      <main className={PAGE_SHELL}>
        <div className="flex h-40 items-center justify-center">
          <Spinner size="md" className="border-ink/20 border-t-accent" />
        </div>
      </main>
    );
  }

  const canShowReviewer = me.roles.includes('reviewer');
  const publicHref = `/profiles/${encodeURIComponent(me.profileSlug)}`;

  async function copyProfileLink() {
    try {
      const pathname = getPathname({ href: publicHref, locale });
      await navigator.clipboard.writeText(
        new URL(pathname, window.location.origin).href,
      );
      toast.success(t('linkCopied'));
    } catch {
      toast.error(t('copyFailed'));
    }
  }

  return (
    <main className={PAGE_SHELL}>
      <section className="mx-auto max-w-2xl rounded-2xl border border-ink/10 bg-surface p-6 shadow-sm sm:p-8">
        <h1 className="font-serif text-2xl font-bold text-ink">{t('title')}</h1>
        <p className="mt-2 text-sm text-ink/70">{t('subtitle')}</p>

        <form onSubmit={handleSubmit(onSubmit)} className="mt-6 space-y-4">
          <FormField
            label={t('displayName')}
            error={errors.displayName}
            required
          >
            <input
              {...register('displayName', {
                validate: (value) =>
                  value.trim().length > 0 || t('nameRequired'),
                maxLength: {
                  value: 200,
                  message: t('textTooLong', { max: 200 }),
                },
              })}
              className={fieldClass}
              autoComplete="name"
              maxLength={200}
            />
          </FormField>

          <FormField label={t('affiliation')}>
            <input
              {...register('affiliation', {
                maxLength: {
                  value: 500,
                  message: t('textTooLong', { max: 500 }),
                },
              })}
              className={fieldClass}
              autoComplete="organization"
              maxLength={500}
            />
          </FormField>

          <FormField label={t('bio')} hint={t('bioHint')} error={errors.bio}>
            <textarea
              {...register('bio', {
                maxLength: {
                  value: 2000,
                  message: t('textTooLong', { max: 2000 }),
                },
              })}
              rows={5}
              maxLength={2000}
              className={fieldClass}
            />
          </FormField>

          <FormField
            label={t('orcid')}
            required
            error={errors.orcid && t('orcidInvalid')}
          >
            <input
              {...register('orcid', {
                validate: (value) =>
                  isValidOrcidId(value.trim().toUpperCase()) ||
                  t('orcidInvalid'),
              })}
              dir="ltr"
              maxLength={19}
              placeholder="0000-0000-0000-0000"
              className={`${fieldClass} font-mono`}
            />
          </FormField>

          <FormField label={t('reviewKeywords')}>
            <textarea
              {...register('reviewKeywords', {
                maxLength: {
                  value: 2000,
                  message: t('textTooLong', { max: 2000 }),
                },
              })}
              rows={3}
              maxLength={2000}
              className={fieldClass}
            />
          </FormField>

          <label className="group flex cursor-pointer items-start justify-between gap-4 rounded-xl border border-ink/10 bg-ink/[0.015] p-4 transition-colors hover:border-ink/20 hover:bg-ink/[0.03] has-[:checked]:border-accent/40 has-[:checked]:bg-accent/[0.04] focus-within:ring-2 focus-within:ring-accent/30">
            <div className="space-y-1.5">
              <span className="block text-sm font-semibold text-ink/90">
                {t('publicVisibility')}
              </span>
              <p className="text-xs leading-relaxed text-ink/60">
                {t('publicVisibilityHint')}
              </p>
            </div>
            <div className="relative mt-0.5 shrink-0">
              <input
                type="checkbox"
                {...register('profilePublic')}
                className="peer absolute inset-0 z-10 m-0 size-full cursor-pointer opacity-0"
              />
              <div className="h-6 w-11 rounded-full bg-ink/15 transition-colors peer-checked:bg-accent peer-focus-visible:ring-2 peer-focus-visible:ring-accent/40" />
              <div className="pointer-events-none absolute start-0.5 top-0.5 size-5 rounded-full bg-white shadow-sm transition-transform peer-checked:translate-x-5 rtl:peer-checked:-translate-x-5" />
            </div>
          </label>

          {profilePublic && publicationsQuery.isPending && (
            <p className="text-sm text-ink/65">{t('loadingWorks')}</p>
          )}
          {profilePublic && publicationsQuery.isError && (
            <Button
              type="button"
              variant="outline"
              onClick={() => void publicationsQuery.refetch()}
            >
              {t('retryWorks')}
            </Button>
          )}
          {profilePublic && (options.length > 0 || hasUnavailableFeatured) && (
            <fieldset className="space-y-3 rounded-xl border border-ink/10 p-4">
              <legend className="px-1 text-sm font-semibold text-ink">
                {t('featuredPublications')}
              </legend>
              <p className="text-sm text-ink/65">
                {t('featuredHint', { count: selectedIds.length })}
              </p>
              {hasUnavailableFeatured && (
                <div className="flex flex-wrap items-center gap-2 text-sm text-ink/65">
                  <span>{t('unavailableFeatured')}</span>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() =>
                      setValue(
                        'featuredPublicationIds',
                        featured.map(({ id }) => id),
                        { shouldDirty: true },
                      )
                    }
                  >
                    {t('clearUnavailableFeatured')}
                  </Button>
                </div>
              )}
              {options.length > 0 && (
                <div className="max-h-64 space-y-1 overflow-auto">
                  {options.map((item) => {
                    const checked = selectedIds.includes(item.id);
                    return (
                      <label
                        key={item.id}
                        className="flex items-start gap-3 rounded-md p-2 text-sm hover:bg-ink/5"
                      >
                        <input
                          type="checkbox"
                          className="mt-0.5 size-4 shrink-0 accent-accent"
                          checked={checked}
                          disabled={!checked && selectedIds.length >= 3}
                          onChange={(event) =>
                            setValue(
                              'featuredPublicationIds',
                              event.target.checked
                                ? [...selectedIds, item.id]
                                : selectedIds.filter((id) => id !== item.id),
                              { shouldDirty: true },
                            )
                          }
                        />
                        {researcherPublicationTitle(item, locale)}
                      </label>
                    );
                  })}
                </div>
              )}
              {publicationsQuery.hasNextPage && (
                <Button
                  type="button"
                  variant="outline"
                  loading={publicationsQuery.isFetchingNextPage}
                  onClick={() => void publicationsQuery.fetchNextPage()}
                >
                  {t('loadMoreWorks')}
                </Button>
              )}
            </fieldset>
          )}

          {canShowReviewer && (
            <fieldset className="space-y-3 rounded-xl border border-ink/10 p-4">
              <legend className="px-1 text-sm font-semibold text-ink">
                {t('reviewerSection')}
              </legend>
              <label className="flex items-start gap-3 text-sm text-ink">
                <input
                  type="checkbox"
                  {...register('reviewerProfilePublic')}
                  className="mt-0.5 size-4 accent-accent"
                />
                {t('showReviewer')}
              </label>
              {reviewerProfilePublic && (
                <FormField label={t('reviewAreas')} hint={t('reviewAreasHint')}>
                  <input
                    {...register('publicReviewAreas')}
                    className={fieldClass}
                    maxLength={500}
                  />
                </FormField>
              )}
            </fieldset>
          )}

          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" loading={isSubmitting}>
              {t('save')}
            </Button>
            <Button
              type="button"
              variant="outline"
              aria-expanded={preview}
              onClick={() => setPreview(!preview)}
            >
              {t(preview ? 'hidePreview' : 'preview')}
            </Button>
            {me.profilePublic ? (
              <>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => void copyProfileLink()}
                >
                  {t('copyLink')}
                </Button>
                <Link
                  href={publicHref}
                  className="text-sm font-semibold text-accent hover:underline"
                >
                  {t('viewPublicProfile')}
                </Link>
              </>
            ) : (
              <span className="text-sm text-ink/55">{t('privateProfile')}</span>
            )}
          </div>
        </form>
      </section>
      {preview && (
        <section
          className="mx-auto mt-8 max-w-2xl border-t border-ink/10 pt-6"
          aria-label={t('preview')}
        >
          <p className="mb-4 text-sm font-semibold text-ink/65">
            {t('previewHint')}
          </p>
          {!firstPage || needsMoreForPreview ? (
            <p className="text-sm text-ink/65">
              {t(
                publicationsQuery.isError || isFetchNextPageError
                  ? 'worksUnavailable'
                  : 'loadingWorks',
              )}
            </p>
          ) : (
            <ResearcherProfileView
              preview
              profile={{
                slug: me.profileSlug,
                displayName: displayName.trim() || me.displayName,
                affiliation: affiliation.trim() || null,
                bio: bio.trim() || null,
                orcid: isValidOrcidId(orcid.trim().toUpperCase())
                  ? orcid.trim().toUpperCase()
                  : me.orcid,
                reviewKeywords: reviewKeywords.trim() || null,
                reviewer:
                  canShowReviewer && reviewerProfilePublic
                    ? { areas: publicReviewAreas.trim() || null }
                    : null,
                featuredPublications: featured,
                publications: previewPublications,
                totalPublications: firstPage.total,
                hasMorePublications: false,
              }}
            />
          )}
        </section>
      )}
    </main>
  );
}
