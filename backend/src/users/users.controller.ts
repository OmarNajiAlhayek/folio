import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthGuard } from '@nestjs/passport';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { AllowAuthenticated } from '../common/decorators/allow-authenticated.decorator';
import { Permissions } from '../common/decorators/permissions.decorator';
import { PermissionsGuard } from '../common/guards/permissions.guard';
import type { RequestUser } from '../common/types/request-user';
import { PERMISSION_SLUGS, ROLE_SLUGS } from '../rbac/permission-slugs';
import { CreateRoleInvitationDto } from './dto/create-role-invitation.dto';
import { ListUsersQueryDto } from './dto/list-users.query.dto';
import { UpdateUserRolesDto } from './dto/update-user-roles.dto';
import { JournalRoleHoldersQueryDto } from './dto/journal-role-holders.query.dto';
import { SetSectionEditorJournalsDto } from './dto/set-section-editor-journals.dto';
import { UsersService } from './users.service';

@ApiTags('users')
@Controller('users')
@UseGuards(AuthGuard('jwt'), PermissionsGuard)
@ApiBearerAuth('JWT')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Get()
  @Permissions(
    PERMISSION_SLUGS.USERS_MANAGE_ROLES,
    PERMISSION_SLUGS.JOURNAL_MANAGE_STAFF,
  )
  listForRoleAdmin(
    @Query() query: ListUsersQueryDto,
    @CurrentUser() actor: RequestUser,
  ) {
    return this.usersService.listForRoleAdmin(
      {
        q: query.q,
        role: query.role,
        joinedFrom: query.joinedFrom,
        joinedTo: query.joinedTo,
        tzOffset: query.tzOffset,
        limit: query.limit ?? 20,
        offset: query.offset ?? 0,
      },
      actor,
    );
  }

  @Get('me/role-invitations')
  @AllowAuthenticated()
  myRoleInvitations(
    @CurrentUser() user: RequestUser,
    @Query('history') history?: string,
  ) {
    return this.usersService.listMyRoleInvitations(
      user.sub,
      history === 'true',
    );
  }

  @Get('reviewer-candidates')
  @Permissions(PERMISSION_SLUGS.SUBMISSION_ASSIGN_REVIEWER)
  reviewerCandidates() {
    return this.usersService.listReviewerCandidates();
  }

  @Get('copyeditor-candidates')
  @Permissions(PERMISSION_SLUGS.SUBMISSION_ASSIGN_COPYEDITOR)
  copyeditorCandidates() {
    return this.usersService.listCopyeditorCandidates();
  }

  @Get('journal-role-holders')
  @Permissions(
    PERMISSION_SLUGS.USERS_MANAGE_ROLES,
    PERMISSION_SLUGS.JOURNAL_MANAGE_STAFF,
  )
  journalRoleHolders(
    @Query() query: JournalRoleHoldersQueryDto,
    @CurrentUser() actor: RequestUser,
  ) {
    return this.usersService.listJournalRoleHolders(query.roleSlug, actor);
  }

  @Get(':id/section-editor-journals')
  @AllowAuthenticated()
  getSectionEditorJournals(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() actor: RequestUser,
  ) {
    // Staff assignments are not public: the person themself or a role admin.
    if (
      id !== actor.sub &&
      !actor.permissionSlugs.includes(PERMISSION_SLUGS.USERS_MANAGE_ROLES) &&
      !actor.permissionSlugs.includes(PERMISSION_SLUGS.JOURNAL_MANAGE_STAFF)
    ) {
      throw new ForbiddenException({
        message: 'You cannot view this user’s journal assignments',
        code: 'FORBIDDEN',
      });
    }
    return this.usersService.visibleJournalScope(
      id,
      ROLE_SLUGS.SECTION_EDITOR,
      actor,
    );
  }

  @Put(':id/section-editor-journals')
  @Permissions(
    PERMISSION_SLUGS.USERS_MANAGE_ROLES,
    PERMISSION_SLUGS.JOURNAL_MANAGE_STAFF,
  )
  setSectionEditorJournals(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SetSectionEditorJournalsDto,
    @CurrentUser() actor: RequestUser,
  ) {
    return this.usersService.setSectionEditorJournals(
      id,
      dto.journals,
      actor.sub,
    );
  }

  @Get(':id/editor-journals')
  @Permissions(
    PERMISSION_SLUGS.USERS_MANAGE_ROLES,
    PERMISSION_SLUGS.JOURNAL_MANAGE_STAFF,
  )
  getEditorJournals(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() actor: RequestUser,
  ) {
    return this.usersService.visibleJournalScope(id, ROLE_SLUGS.EDITOR, actor);
  }

  @Put(':id/editor-journals')
  @Permissions(
    PERMISSION_SLUGS.USERS_MANAGE_ROLES,
    PERMISSION_SLUGS.JOURNAL_MANAGE_STAFF,
  )
  setEditorJournals(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SetSectionEditorJournalsDto,
    @CurrentUser() actor: RequestUser,
  ) {
    return this.usersService.setEditorJournals(id, dto.journals, actor.sub);
  }

  @Get(':id/journal-manager-journals')
  @Permissions(PERMISSION_SLUGS.USERS_MANAGE_ROLES)
  getJournalManagerJournals(@Param('id', ParseUUIDPipe) id: string) {
    return this.usersService.getJournalManagerJournals(id);
  }

  @Put(':id/journal-manager-journals')
  @Permissions(PERMISSION_SLUGS.USERS_MANAGE_ROLES)
  setJournalManagerJournals(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SetSectionEditorJournalsDto,
    @CurrentUser() actor: RequestUser,
  ) {
    return this.usersService.setJournalManagerJournals(
      id,
      dto.journals,
      actor.sub,
    );
  }

  @Get(':id/reviewer-journals')
  @Permissions(
    PERMISSION_SLUGS.USERS_MANAGE_ROLES,
    PERMISSION_SLUGS.JOURNAL_MANAGE_STAFF,
  )
  getReviewerJournals(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() actor: RequestUser,
  ) {
    return this.usersService.visibleJournalScope(
      id,
      ROLE_SLUGS.REVIEWER,
      actor,
    );
  }

  @Put(':id/reviewer-journals')
  @Permissions(
    PERMISSION_SLUGS.USERS_MANAGE_ROLES,
    PERMISSION_SLUGS.JOURNAL_MANAGE_STAFF,
  )
  setReviewerJournals(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SetSectionEditorJournalsDto,
    @CurrentUser() actor: RequestUser,
  ) {
    return this.usersService.setReviewerJournals(id, dto.journals, actor.sub);
  }

  @Post(':id/role-invitations')
  @Permissions(PERMISSION_SLUGS.USERS_MANAGE_ROLES)
  createRoleInvitation(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateRoleInvitationDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.usersService.createRoleInvitation(
      user.sub,
      id,
      dto.roleSlug,
      dto.journalSlug,
    );
  }

  @Delete(':id/role-invitations/:invitationId')
  @Permissions(PERMISSION_SLUGS.USERS_MANAGE_ROLES)
  cancelRoleInvitation(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('invitationId', ParseUUIDPipe) invitationId: string,
    @CurrentUser() actor: RequestUser,
  ) {
    return this.usersService.cancelRoleInvitation(id, invitationId, actor.sub);
  }

  @Patch(':id/roles')
  @Permissions(PERMISSION_SLUGS.USERS_MANAGE_ROLES)
  updateRoles(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateUserRolesDto,
    @CurrentUser() actor: RequestUser,
  ) {
    return this.usersService.changeRolesForUser(
      id,
      { roleSlugs: dto.roleSlugs, add: dto.add, remove: dto.remove },
      actor.sub,
    );
  }

  @Get(':slug/role-history')
  @Permissions(PERMISSION_SLUGS.USERS_MANAGE_ROLES)
  roleHistory(@Param('slug') slug: string, @Query('cursor') cursor?: string) {
    return this.usersService.getRoleHistory(slug, cursor);
  }
}
