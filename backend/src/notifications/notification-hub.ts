import { Injectable, type MessageEvent } from '@nestjs/common';
import { Subject, type Observable } from 'rxjs';
import { filter, map } from 'rxjs/operators';

export type NotificationSsePayload = {
  id: string;
  type: string;
  titleKey: string;
  bodyKey: string;
  params: Record<string, unknown>;
  href: string;
  createdAt: string;
};

type HubEvent =
  | { kind: 'notification'; userId: string; payload: NotificationSsePayload }
  | { kind: 'read-changed'; userId: string };

/** In-process SSE fan-out for clients connected to this API process. */
@Injectable()
export class NotificationHub {
  private readonly bus = new Subject<HubEvent>();

  emitNotification(userId: string, payload: NotificationSsePayload): void {
    this.bus.next({ kind: 'notification', userId, payload });
  }

  emitReadChanged(userId: string): void {
    this.bus.next({ kind: 'read-changed', userId });
  }

  streamForUser(userId: string): Observable<MessageEvent> {
    return this.bus.pipe(
      filter((e) => e.userId === userId),
      map(
        (event): MessageEvent => ({
          type: event.kind,
          data:
            event.kind === 'notification'
              ? JSON.stringify(event.payload)
              : '{}',
        }),
      ),
    );
  }

  heartbeat(): MessageEvent {
    return { type: 'heartbeat', data: '{}' };
  }
}
