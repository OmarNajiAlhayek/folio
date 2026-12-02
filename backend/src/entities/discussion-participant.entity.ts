import { Entity, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import { ReviewDiscussion } from './review-discussion.entity';
import { User } from './user.entity';

@Entity('discussion_participants')
export class DiscussionParticipant {
  @PrimaryColumn('uuid', { name: 'discussion_id' })
  discussionId: string;

  @ManyToOne(() => ReviewDiscussion, (discussion) => discussion.participants, {
    onDelete: 'CASCADE',
  })
  @JoinColumn({ name: 'discussion_id' })
  discussion: ReviewDiscussion;

  @PrimaryColumn('uuid', { name: 'user_id' })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user: User;
}
