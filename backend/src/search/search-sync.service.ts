import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Not, MoreThan, Repository } from 'typeorm';
import { Interval } from '@nestjs/schedule';
import { Submission } from '../entities/submission.entity';
import { User } from '../entities/user.entity';
import { SubmissionStatus } from '../entities/submission-status.enum';
import { SearchService } from './search.service';
import { SearchSyncCheckpoint } from './search-sync-checkpoint.entity';

const BOOTSTRAP_BATCH = 100;
const SYNC_INTERVAL_MS = 5 * 60 * 1000;
const CHECKPOINT_ID = 1;
const UPSERT_CONCURRENCY = 10;

@Injectable()
export class SearchSyncService implements OnModuleInit {
  private readonly logger = new Logger(SearchSyncService.name);
  private lastSyncedAt: Date = new Date(0);
  private reindexInProgress = false;
  private syncInProgress: Promise<void> | null = null;

  constructor(
    private readonly searchService: SearchService,
    @InjectRepository(Submission)
    private readonly submissionsRepo: Repository<Submission>,
    @InjectRepository(User)
    private readonly usersRepo: Repository<User>,
    @InjectRepository(SearchSyncCheckpoint)
    private readonly checkpointRepo: Repository<SearchSyncCheckpoint>,
  ) {}

  async onModuleInit(): Promise<void> {
    if (!this.searchService.isEnabled()) return;
    await this.searchService.ensureCollection();
    await this.searchService.ensureAnalyticsRules();
    await this.searchService.ensureJournalCollections();

    const checkpoint = await this.checkpointRepo.findOne({
      where: { id: CHECKPOINT_ID },
    });
    if (checkpoint) {
      this.lastSyncedAt = checkpoint.lastSyncedAt;
      this.logger.log(
        `Restored sync checkpoint: last synced at ${checkpoint.lastSyncedAt.toISOString()}`,
      );
    }

    try {
      await this.bootstrap();
    } catch (err) {
      this.logger.error(`Typesense bootstrap failed: ${String(err)}`);
    }
  }

  isReindexInProgress(): boolean {
    return this.reindexInProgress;
  }

  @Interval(SYNC_INTERVAL_MS)
  async catchUpSync(): Promise<void> {
    if (
      !this.searchService.isEnabled() ||
      this.reindexInProgress ||
      this.syncInProgress
    )
      return;
    this.syncInProgress = this.syncChanges().finally(() => {
      this.syncInProgress = null;
    });
    await this.syncInProgress;
  }

  private async syncChanges(): Promise<void> {
    try {
      // Capture the window start before any queries so submissions updated
      // during this run are picked up by the next cycle, not silently skipped.
      const queryStart = new Date();
      const since = this.lastSyncedAt;

      const recent = await this.submissionsRepo.find({
        where: {
          status: SubmissionStatus.PUBLISHED,
          updatedAt: MoreThan(since),
        },
        order: { publishedAt: 'ASC' },
      });
      if (recent.length > 0) {
        await this.indexBatch(recent);
        this.logger.log(`catch-up sync indexed ${recent.length} submission(s)`);
      }

      const unpublished = await this.submissionsRepo.find({
        where: {
          status: Not(SubmissionStatus.PUBLISHED),
          updatedAt: MoreThan(since),
        },
        select: ['id', 'journalId'],
      });
      for (let i = 0; i < unpublished.length; i += UPSERT_CONCURRENCY) {
        const chunk = unpublished.slice(i, i + UPSERT_CONCURRENCY);
        await Promise.all(
          chunk.map((sub) =>
            this.searchService.deleteDocument(sub.id, sub.journalId),
          ),
        );
      }
      if (unpublished.length > 0) {
        this.logger.log(
          `catch-up sync pruned ${unpublished.length} non-published document(s)`,
        );
      }

      await this.saveCheckpoint(queryStart);
    } catch (err) {
      this.logger.error(
        `Catch-up sync failed — checkpoint NOT advanced: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  /** Rebuild indexed documents while preserving each collection's curation rules. */
  async reindex(): Promise<void> {
    if (!this.searchService.isEnabled()) return;
    if (this.reindexInProgress) return;
    this.reindexInProgress = true;
    try {
      await this.syncInProgress;
      this.logger.log('Reindex triggered — rebuilding publication documents');
      await this.searchService.ensureCollection();
      await this.searchService.ensureAnalyticsRules();
      await this.searchService.ensureJournalCollections();
      this.lastSyncedAt = new Date(0);
      await this.saveCheckpoint(this.lastSyncedAt);
      await this.searchService.rebuildIndex(() => this.bootstrap());
    } finally {
      this.reindexInProgress = false;
    }
  }

  private async bootstrap(): Promise<void> {
    const queryStart = new Date();
    const submissions = await this.submissionsRepo.find({
      where: { status: SubmissionStatus.PUBLISHED },
      order: { publishedAt: 'ASC' },
    });
    for (let i = 0; i < submissions.length; i += BOOTSTRAP_BATCH) {
      await this.indexBatch(submissions.slice(i, i + BOOTSTRAP_BATCH));
    }
    await this.saveCheckpoint(queryStart);
    this.logger.log(
      `bootstrapped ${submissions.length} published document(s) into Typesense`,
    );
  }

  private async saveCheckpoint(date: Date): Promise<void> {
    this.lastSyncedAt = date;
    try {
      await this.checkpointRepo.save({ id: CHECKPOINT_ID, lastSyncedAt: date });
    } catch (err) {
      this.logger.warn(`Failed to persist sync checkpoint: ${String(err)}`);
    }
  }

  private async indexBatch(submissions: Submission[]): Promise<void> {
    const authorIds = [...new Set(submissions.map((s) => s.authorId))];
    const authors = await this.usersRepo.findBy(
      authorIds.map((id) => ({ id })),
    );
    const authorMap = new Map(authors.map((a) => [a.id, a.displayName ?? '']));

    for (let i = 0; i < submissions.length; i += UPSERT_CONCURRENCY) {
      const chunk = submissions.slice(i, i + UPSERT_CONCURRENCY);
      await Promise.all(
        chunk.map((sub) =>
          this.searchService.upsertDocument(
            sub,
            authorMap.get(sub.authorId) ?? '',
          ),
        ),
      );
    }
  }
}
