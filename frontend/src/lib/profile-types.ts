import type { PublicationListItem } from './publication-types';

export type PublicResearcherProfile = {
  slug: string;
  displayName: string;
  affiliation: string | null;
  bio: string | null;
  orcid: string | null;
  reviewKeywords: string | null;
  reviewer: { areas: string | null } | null;
  publications: PublicationListItem[];
  featuredPublications: PublicationListItem[];
  totalPublications: number;
  hasMorePublications: boolean;
};

export type ResearcherPublicationOptions = {
  items: PublicationListItem[];
  featured: PublicationListItem[];
  total: number;
  hasMore: boolean;
  pageSize: number;
};
