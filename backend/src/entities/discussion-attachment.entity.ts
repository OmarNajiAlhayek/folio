import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { BaseEntity } from '../common/base.entity';
import { ReviewDiscussionMessage } from './review-discussion-message.entity';

@Entity('discussion_attachments')
@Index('ix_discussion_attachments_message', ['messageId'])
export class DiscussionAttachment extends BaseEntity {
  @Column({ name: 'message_id', type: 'uuid' })
  messageId: string;

  @ManyToOne(() => ReviewDiscussionMessage, (message) => message.attachments, {
    onDelete: 'CASCADE',
  })
  @JoinColumn({ name: 'message_id' })
  message: ReviewDiscussionMessage;

  @Column({ name: 'original_name', type: 'varchar', length: 255 })
  originalName: string;

  @Column({ type: 'bytea', select: false })
  contents: Buffer;
}
