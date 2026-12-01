import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { NotificationsService } from './notifications.service';
import { NotificationHub } from './notification-hub';
import { Notification } from '../entities/notification.entity';
import { NOTIFICATION_TYPE } from './notification-types';

describe('NotificationsService', () => {
  let service: NotificationsService;
  let repo: {
    findOne: jest.Mock;
    find: jest.Mock;
    create: jest.Mock;
    count: jest.Mock;
    update: jest.Mock;
    createQueryBuilder: jest.Mock;
  };
  let insertQb: {
    insert: jest.Mock;
    into: jest.Mock;
    values: jest.Mock;
    orIgnore: jest.Mock;
    returning: jest.Mock;
    execute: jest.Mock;
  };
  let hub: NotificationHub;

  beforeEach(async () => {
    insertQb = {
      insert: jest.fn().mockReturnThis(),
      into: jest.fn().mockReturnThis(),
      values: jest.fn().mockReturnThis(),
      orIgnore: jest.fn().mockReturnThis(),
      returning: jest.fn().mockReturnThis(),
      execute: jest.fn().mockResolvedValue({
        raw: [
          {
            id: 'n-new',
            user_id: 'u1',
            type: NOTIFICATION_TYPE.REVIEWER_INVITED,
            title_key: 'Notifications.reviewerInvited.title',
            body_key: 'Notifications.reviewerInvited.body',
            params: {},
            href: '/assignments',
            idempotency_key: 'reviewer_invited:a2',
            read_at: null,
            created_at: new Date(),
          },
        ],
      }),
    };
    repo = {
      findOne: jest.fn(),
      find: jest.fn().mockResolvedValue([]),
      create: jest.fn((x) => x),
      count: jest.fn().mockResolvedValue(2),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
      createQueryBuilder: jest.fn().mockReturnValue(insertQb),
    };
    hub = new NotificationHub();
    jest.spyOn(hub, 'emitNotification');

    const module = await Test.createTestingModule({
      providers: [
        NotificationsService,
        { provide: getRepositoryToken(Notification), useValue: repo },
        { provide: NotificationHub, useValue: hub },
      ],
    }).compile();

    service = module.get(NotificationsService);
  });

  it('createIfAbsent returns null when idempotency key exists', async () => {
    repo.find.mockResolvedValue([{ idempotencyKey: 'reviewer_invited:a1' }]);
    const result = await service.createIfAbsent({
      userId: 'u1',
      type: NOTIFICATION_TYPE.REVIEWER_INVITED,
      href: '/assignments',
      idempotencyKey: 'reviewer_invited:a1',
    });
    expect(result).toBeNull();
    expect(insertQb.execute).not.toHaveBeenCalled();
  });

  it('emitCreated pushes to hub', () => {
    const row = {
      id: 'n-1',
      userId: 'u1',
      type: NOTIFICATION_TYPE.REVIEWER_INVITED,
      titleKey: 'Notifications.reviewerInvited.title',
      bodyKey: 'Notifications.reviewerInvited.body',
      params: {},
      href: '/assignments',
      idempotencyKey: 'k1',
      readAt: null,
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
    } as Notification;
    service.emitCreated([row]);
    expect(hub.emitNotification).toHaveBeenCalledWith(
      'u1',
      expect.objectContaining({ id: 'n-1' }),
    );
  });

  it('createManyIfAbsent skips existing idempotency keys', async () => {
    repo.find.mockResolvedValue([{ idempotencyKey: 'reviewer_invited:a1' }]);
    const result = await service.createManyIfAbsent([
      {
        userId: 'u1',
        type: NOTIFICATION_TYPE.REVIEWER_INVITED,
        href: '/assignments',
        idempotencyKey: 'reviewer_invited:a1',
      },
      {
        userId: 'u2',
        type: NOTIFICATION_TYPE.REVIEWER_INVITED,
        href: '/assignments',
        idempotencyKey: 'reviewer_invited:a2',
      },
    ]);
    expect(repo.find).toHaveBeenCalledWith({
      where: { idempotencyKey: expect.anything() },
      select: ['idempotencyKey'],
    });
    expect(insertQb.values).toHaveBeenCalledWith([
      expect.objectContaining({ idempotencyKey: 'reviewer_invited:a2' }),
    ]);
    expect(result).toHaveLength(1);
  });

  it('unreadCount queries unread rows', async () => {
    await service.unreadCount('u1');
    expect(repo.count).toHaveBeenCalledWith({
      where: { userId: 'u1', readAt: expect.anything() },
    });
  });

  it('streams a PostgreSQL insert to the recipient with its translation keys', async () => {
    const recipient = jest.fn();
    const other = jest.fn();
    const subscription = hub.streamForUser('u1').subscribe(recipient);
    subscription.add(hub.streamForUser('u2').subscribe(other));
    const row = await service.createIfAbsent({
      userId: 'u1',
      type: NOTIFICATION_TYPE.REVIEWER_INVITED,
      href: '/assignments',
      idempotencyKey: 'reviewer_invited:a2',
    });
    expect(row).not.toBeNull();
    service.emitCreated(row ? [row] : []);
    expect(recipient).toHaveBeenCalledWith({
      type: 'notification',
      data: expect.stringContaining('Notifications.reviewerInvited.title'),
    });
    expect(other).not.toHaveBeenCalled();
    subscription.unsubscribe();
  });

  it('streams read changes only when the database updates a row', async () => {
    const recipient = jest.fn();
    const subscription = hub.streamForUser('u1').subscribe(recipient);
    repo.update.mockResolvedValueOnce({ affected: 0 });
    await service.markAllRead('u1');
    expect(recipient).not.toHaveBeenCalled();
    await service.markAllRead('u1');
    expect(recipient).toHaveBeenCalledWith({
      type: 'read-changed',
      data: '{}',
    });
    subscription.unsubscribe();
  });
});
