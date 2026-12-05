import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from '../common/base.entity';

export type RoleHistoryAction =
  | 'role_granted'
  | 'role_revoked'
  | 'journal_assigned'
  | 'journal_unassigned';
export type RoleHistorySource = 'system' | 'admin' | 'invitation' | 'seed';

@Entity('user_role_history')
@Index('ix_user_role_history_timeline', ['userId', 'occurredAt', 'id'])
export class UserRoleHistory extends BaseEntity {
  @Column({ name: 'user_id', type: 'uuid' })
  userId: string;

  @Column({
    name: 'occurred_at',
    type: 'timestamptz',
    precision: 3,
    default: () => 'statement_timestamp()',
  })
  occurredAt: Date;

  @Column({ type: 'text' })
  action: RoleHistoryAction;

  @Column({ name: 'role_slug', type: 'text' })
  roleSlug: string;

  @Column({ name: 'actor_id', type: 'uuid', nullable: true })
  actorId: string | null;

  @Column({ name: 'actor_name', type: 'text', nullable: true })
  actorName: string | null;

  @Column({ type: 'text' })
  source: RoleHistorySource;

  @Column({ name: 'journal_id', type: 'uuid', nullable: true })
  journalId: string | null;

  @Column({ name: 'journal_slug', type: 'text', nullable: true })
  journalSlug: string | null;
}
