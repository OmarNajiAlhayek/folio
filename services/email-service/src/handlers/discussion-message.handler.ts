import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import type { DiscussionMessageEvent } from '@folio/shared/contracts/email-events';
import { discussionMessageKey } from '@folio/shared/messaging/idempotency';
import {
  EMAIL_PROVIDER_TOKEN,
  EmailProvider,
} from '../providers/email-provider';
import { TemplatesService } from '../templates/templates.service';
import {
  preclaimCopyeditEmail,
  renderAndSendCopyeditEmail,
} from './copyedit-email.util';
import { ACK, HandlerOutcome } from './handler-result';

const TEMPLATE = 'discussion-message';

@Injectable()
export class DiscussionMessageHandler {
  private readonly logger = new Logger(DiscussionMessageHandler.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @Inject(EMAIL_PROVIDER_TOKEN) private readonly provider: EmailProvider,
    private readonly templates: TemplatesService,
  ) {}

  async handle(event: DiscussionMessageEvent): Promise<HandlerOutcome> {
    if (
      event.idempotencyKey !==
      discussionMessageKey(event.messageId, event.recipientId)
    ) {
      return { kind: 'nack-no-requeue', reason: 'bad idempotency key' };
    }

    const row = await this.dataSource.transaction((em) =>
      preclaimCopyeditEmail(
        em,
        event.idempotencyKey,
        event.email,
        TEMPLATE,
        event,
      ),
    );
    if (row.status === 'sent') return ACK;

    return renderAndSendCopyeditEmail(
      {
        dataSource: this.dataSource,
        provider: this.provider,
        templates: this.templates,
        logger: this.logger,
      },
      row,
      {
        idempotencyKey: event.idempotencyKey,
        recipient: event.email,
        template: TEMPLATE,
        emailLocale: event.emailLocale,
        templateVars: {
          discussionUrl: event.discussionUrl,
          isArabic: event.emailLocale === 'ar',
        },
      },
    );
  }
}
