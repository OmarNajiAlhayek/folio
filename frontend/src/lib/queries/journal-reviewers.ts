'use client';

import { useQuery } from '@tanstack/react-query';
import { apiJson } from '@/lib/api';
import type { ReviewerStatsSummary } from './reviewers';

export type ReviewerJournal = {
  slug: string;
  titleEn: string;
  titleAr: string;
};

export type JournalReviewer = {
  id: string;
  displayName: string;
  email: string;
  affiliation: string | null;
  currentMember: boolean;
  willingToReview: boolean;
  available: boolean;
  stats: ReviewerStatsSummary & { active: number; overdue: number };
};

export type JournalReviewAssignment = {
  assignmentId: string;
  submissionSlug: string | null;
  submissionTitle: string;
  round: number;
  status: string;
  assignedAt: string;
  respondedAt: string | null;
  responseDueAt: string | null;
  reviewDueAt: string | null;
  submittedAt: string | null;
  overdue: boolean;
};

type Page<T> = { items: T[]; total: number; page: number; pageSize: number };
type ReviewerDetail = {
  reviewer: JournalReviewer;
  history: Page<JournalReviewAssignment>;
};

export function useReviewerJournals() {
  return useQuery({
    queryKey: ['journalReviewers', 'journals'],
    queryFn: ({ signal }) =>
      apiJson<ReviewerJournal[]>('/journals/reviewer-history/options', {
        signal,
      }),
    retry: false,
  });
}

export function useJournalReviewers(
  slug: string,
  search: string,
  page: number,
) {
  const q = search.trim();
  return useQuery({
    queryKey: ['journalReviewers', 'list', slug, q, page],
    queryFn: ({ signal }) => {
      const params = new URLSearchParams({ q, page: String(page) });
      return apiJson<Page<JournalReviewer>>(
        `/journals/${encodeURIComponent(slug)}/reviewers?${params}`,
        { signal },
      );
    },
    retry: false,
  });
}

export function useJournalReviewer(
  slug: string,
  reviewerId: string,
  page: number,
) {
  return useQuery({
    queryKey: ['journalReviewers', 'history', slug, reviewerId, page],
    queryFn: ({ signal }) =>
      apiJson<ReviewerDetail>(
        `/journals/${encodeURIComponent(slug)}/reviewers/${encodeURIComponent(reviewerId)}?page=${page}`,
        { signal },
      ),
    retry: false,
  });
}
