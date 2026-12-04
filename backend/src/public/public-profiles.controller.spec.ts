import { NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PublicationCatalogService } from '../submissions/publication-catalog.service';
import { UsersService } from '../users/users.service';
import { PublicProfilesController } from './public-profiles.controller';

describe('PublicProfilesController', () => {
  let controller: PublicProfilesController;
  let toPublicResearcherProfileBySlug: jest.Mock;
  let findPublishedByAuthorId: jest.Mock;

  beforeEach(async () => {
    toPublicResearcherProfileBySlug = jest.fn();
    findPublishedByAuthorId = jest.fn();

    const moduleRef = await Test.createTestingModule({
      controllers: [PublicProfilesController],
      providers: [
        {
          provide: UsersService,
          useValue: { toPublicResearcherProfileBySlug },
        },
        {
          provide: PublicationCatalogService,
          useValue: { findPublishedByAuthorId },
        },
      ],
    }).compile();

    controller = moduleRef.get(PublicProfilesController);
  });

  it('returns an opted-in profile with its published articles', async () => {
    const profile = {
      slug: 'researcher',
      displayName: 'Researcher',
      affiliation: 'University',
      bio: 'Research bio',
      orcid: '0000-0002-1825-0097',
      reviewKeywords: 'linguistics',
    };
    const record = {
      ...profile,
      userId: 'user-1',
      featuredPublicationIds: ['article-1'],
    };
    const publications = {
      items: [],
      featured: [{ id: 'article-1', title: 'Published work' }],
      total: 1,
      hasMore: false,
    };
    toPublicResearcherProfileBySlug.mockResolvedValue(record);
    findPublishedByAuthorId.mockResolvedValue(publications);

    await expect(controller.getProfile('researcher')).resolves.toEqual({
      ...profile,
      publications: publications.items,
      featuredPublications: publications.featured,
      totalPublications: 1,
      hasMorePublications: false,
    });
    expect(findPublishedByAuthorId).toHaveBeenCalledWith(
      'user-1',
      ['article-1'],
      1,
      true,
    );
  });

  it('returns not found and does not query articles for a private profile', async () => {
    toPublicResearcherProfileBySlug.mockResolvedValue(null);

    await expect(controller.getProfile('researcher')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(findPublishedByAuthorId).not.toHaveBeenCalled();
  });
});
