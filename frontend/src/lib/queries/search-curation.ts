import { apiJson } from '@/lib/api';
import type {
  ArticleLabel,
  SearchAnalytics,
  SearchCurationScopes,
  SearchOverride,
  SearchStatus,
  SearchSynonym,
} from '@/lib/search-curation';
import type { ArticleHit } from '@/components/article-picker';

function scopedPath(
  path: string,
  journal?: string,
  params = new URLSearchParams(),
) {
  if (journal) params.set('journal', journal);
  const query = params.toString();
  return `/editor/search/${path}${query ? `?${query}` : ''}`;
}

export function fetchSearchScopes(): Promise<SearchCurationScopes> {
  return apiJson('/editor/search/scopes');
}

export function fetchSearchStatus(journal?: string): Promise<SearchStatus> {
  return apiJson(scopedPath('status', journal));
}

export function fetchSearchOverrides(
  journal?: string,
): Promise<SearchOverride[]> {
  return apiJson(scopedPath('overrides', journal));
}

export function fetchSearchSynonyms(
  journal?: string,
): Promise<SearchSynonym[]> {
  return apiJson(scopedPath('synonyms', journal));
}

export function fetchSearchAnalytics(
  journal?: string,
): Promise<SearchAnalytics> {
  return apiJson(scopedPath('analytics', journal));
}

export function findCurationArticles(
  q: string,
  journal?: string,
): Promise<ArticleHit[]> {
  return apiJson(scopedPath('articles', journal, new URLSearchParams({ q })));
}

export async function fetchArticleLabels(
  ids: string[],
  journal?: string,
): Promise<ArticleLabel[]> {
  const results: ArticleLabel[] = [];
  for (let offset = 0; offset < ids.length; offset += 100) {
    const params = new URLSearchParams({
      ids: ids.slice(offset, offset + 100).join(','),
    });
    results.push(
      ...(await apiJson<ArticleLabel[]>(
        scopedPath('article-labels', journal, params),
      )),
    );
  }
  return results;
}

export async function upsertSearchOverride(
  id: string,
  body: {
    rule: { query: string; match: 'exact' | 'contains' };
    includes?: { id: string; position: number }[];
    excludes?: { id: string }[];
  },
  journal?: string,
): Promise<void> {
  await apiJson(scopedPath(`overrides/${encodeURIComponent(id)}`, journal), {
    method: 'PUT',
    body: JSON.stringify(body),
  });
}

export async function deleteSearchOverride(
  id: string,
  journal?: string,
): Promise<void> {
  await apiJson(scopedPath(`overrides/${encodeURIComponent(id)}`, journal), {
    method: 'DELETE',
  });
}

export async function upsertSearchSynonym(
  id: string,
  body: { synonyms: string[]; root?: string },
  journal?: string,
): Promise<void> {
  await apiJson(scopedPath(`synonyms/${encodeURIComponent(id)}`, journal), {
    method: 'PUT',
    body: JSON.stringify(body),
  });
}

export async function deleteSearchSynonym(
  id: string,
  journal?: string,
): Promise<void> {
  await apiJson(scopedPath(`synonyms/${encodeURIComponent(id)}`, journal), {
    method: 'DELETE',
  });
}

export async function triggerSearchReindex(): Promise<void> {
  await apiJson('/editor/search/reindex', { method: 'POST' });
}
