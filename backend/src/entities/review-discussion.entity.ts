import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  OneToMany,
} from 'typeorm';
import { BaseEntity } from '../common/base.entity';
import { ReviewAssignment } from './review-assignment.entity';
import { ReviewDiscussionMessage } from './review-discussion-message.entity';
import { DiscussionStage } from './discussion-stage.enum';
import { Submission } from './submission.entity';
import { SubmissionReviewMethod } from './submission-review-method.enum';
import { DiscussionParticipant } from './discussion-participant.entity';

@Entity('review_discussions')
@Index('ix_review_discussions_assignment', ['assignmentId'])
@Index('ix_discussions_submission_stage', ['submissionId', 'stage'])
export class ReviewDiscussion extends BaseEntity {
  @Column({ name: 'assignment_id', type: 'uuid', nullable: true })
  assignmentId: string | null;

  @ManyToOne(() => ReviewAssignment, (a) => a.discussions, {
    onDelete: 'CASCADE',
  })
  @JoinColumn({ name: 'assignment_id' })
  assignment: ReviewAssignment | null;

  @Column({ name: 'submission_id', type: 'uuid' })
  submissionId: string;

  @ManyToOne(() => Submission, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'submission_id' })
  submission: Submission;

  @Column({ type: 'varchar', length: 16 })
  stage: DiscussionStage;

  @Column({ type: 'int', nullable: true })
  round: number | null;

  @Column({
    name: 'review_method',
    type: 'varchar',
    length: 32,
    nullable: true,
  })
  reviewMethod: SubmissionReviewMethod | null;

  @Column({ type: 'boolean', default: false })
  closed: boolean;

  @Column({ type: 'int', default: 0 })
  position: number;

  @Column({ type: 'varchar', length: 500, default: '' })
  subject: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @OneToMany(() => ReviewDiscussionMessage, (m) => m.discussion, {
    cascade: true,
  })
  messages: ReviewDiscussionMessage[];

  @OneToMany(() => DiscussionParticipant, (p) => p.discussion)
  participants: DiscussionParticipant[];
}
