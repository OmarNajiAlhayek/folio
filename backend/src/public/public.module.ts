import { Module } from '@nestjs/common';
import { PublicSubmissionsController } from './public-submissions.controller';
import { PublicJournalsController } from './public-journals.controller';
import { SubmissionsModule } from '../submissions/submissions.module';
import { JournalsModule } from '../journals/journals.module';
import { UsersModule } from '../users/users.module';
import {
  MyResearcherPublicationsController,
  PublicProfilesController,
} from './public-profiles.controller';

@Module({
  imports: [SubmissionsModule, JournalsModule, UsersModule],
  controllers: [
    PublicSubmissionsController,
    PublicJournalsController,
    PublicProfilesController,
    MyResearcherPublicationsController,
  ],
})
export class PublicModule {}
