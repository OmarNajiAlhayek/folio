"""Index the published development fixtures for the exact-overlap demo."""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import psycopg  # noqa: E402

from app.ml.exact_match.corpus_store import CorpusStore  # noqa: E402
from app.ml.exact_match.exact_match_service import ExactMatchService  # noqa: E402
from app.ml.exact_match.types import CorpusDocument, SourceKind  # noqa: E402
from scripts.import_back_catalog import db_config  # noqa: E402


def main() -> None:
    config = db_config()
    with psycopg.connect(config.conninfo()) as connection:
        publications = connection.execute(
            """
            SELECT id::text, slug, title, title_ar, abstract, abstract_ar,
                   keywords, keywords_ar
            FROM submissions
            WHERE status = 'published'
              AND title LIKE '[Demo catalog]%'
              AND slug LIKE 'demo-catalog-%'
            ORDER BY slug
            """
        ).fetchall()

    if not publications:
        raise SystemExit("No published demo fixtures found. Run the backend seed first.")

    store = CorpusStore.open(config)
    try:
        matcher = ExactMatchService(store)
        changed = 0
        for article_id, slug, title, title_ar, abstract, abstract_ar, keywords, keywords_ar in (
            publications
        ):
            # Mirrors the backend's metadata fallback for PDF-only demo submissions.
            index_title = title_ar or title
            index_abstract = abstract_ar or abstract
            index_keywords = ", ".join(value for value in (keywords_ar, keywords) if value)
            parts = (index_title, index_abstract, index_keywords)
            text = "\n\n".join(value for value in parts if value)
            result = matcher.index_document(
                CorpusDocument(
                    source_kind=SourceKind.FOLIO_SUBMISSION,
                    source_ref=slug,
                    submission_id=article_id,
                    title=index_title,
                    language="ar",
                ),
                text,
            )
            changed += not result.unchanged
        matcher.refresh_stoplist()
    finally:
        store.close()

    print(f"Demo corpus: {len(publications)} published fixtures, {changed} added or updated.")


if __name__ == "__main__":
    main()
