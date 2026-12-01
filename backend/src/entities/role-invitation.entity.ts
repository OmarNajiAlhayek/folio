import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
} from 'typeorm';
import { BaseEntity } from '../common/base.entity';
import { Journal } from './journal.entity';
import { User } from './user.entity';

export enum RoleInvitationStatus {
  INVITED = 'invited',
  ACCEPTED = 'accepted',
  DECLINED = 'declined',
  /** Withdrawn by a journal manager before the invitee answered. */
  CANCELLED = 'cancelled',
}

@Entity('role_invitations')
export class RoleInvitation extends BaseEntity {
  @Column({ name: 'invitee_user_id' })
  inviteeUserId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'invitee_user_id' })
  invitee: User;

  @Column({ name: 'invited_by_user_id' })
  invitedByUserId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'invited_by_user_id' })
  invitedBy: User;

  @Column({ type: 'varchar', length: 32 })
  roleSlug: string;

  @Column({ name: 'journal_id', type: 'uuid', nullable: true })
  journalId: string | null;

  @ManyToOne(() => Journal, { nullable: true, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'journal_id' })
  journal: Journal | null;

  @Column({
    type: 'varchar',
    length: 32,
    default: 'invited',
  })
  status: RoleInvitationStatus;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @Column({
    name: 'cancellation_reason',
    type: 'varchar',
    length: 32,
    nullable: true,
  })
  cancellationReason: 'position_filled' | 'withdrawn' | null;

  @Column({ name: 'resolved_at', type: 'timestamptz', nullable: true })
  resolvedAt: Date | null;
}
