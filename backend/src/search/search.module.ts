import { Global, Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SearchService } from './search.service';
import { SearchSyncService } from './search-sync.service';
import { SearchCurationController } from './search-curation.controller';
import { SearchAnalyticsController } from './search-analytics.controller';
import { TYPESENSE_CLIENT, createTypesenseClient } from './typesense.client';
import { Submission } from '../entities/submission.entity';
import { Journal } from '../entities/journal.entity';
import { User } from '../entities/user.entity';
import { SearchSyncCheckpoint } from './search-sync-checkpoint.entity';
import { RbacModule } from '../rbac/rbac.module';
import { PermissionsGuard } from '../common/guards/permissions.guard';
import { JournalsModule } from '../journals/journals.module';
import { SearchCurationAccessService } from './search-curation-access.service';

@Global()
@Module({
  imports: [
    ConfigModule,
    RbacModule,
    JournalsModule,
    TypeOrmModule.forFeature([Submission, User, Journal, SearchSyncCheckpoint]),
  ],
  controllers: [SearchCurationController, SearchAnalyticsController],
  providers: [
    {
      provide: TYPESENSE_CLIENT,
      inject: [ConfigService],
      useFactory: (config: ConfigService) => createTypesenseClient(config),
    },
    {
      provide: 'TYPESENSE_COLLECTION_NAME',
      inject: [ConfigService],
      useFactory: (config: ConfigService) =>
        config.get<string>('TYPESENSE_COLLECTION', 'publications'),
    },
    SearchService,
    SearchCurationAccessService,
    SearchSyncService,
    PermissionsGuard,
  ],
  exports: [SearchService],
})
export class SearchModule {}
