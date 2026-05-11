import { Test, TestingModule } from '@nestjs/testing';
import { SeoController } from './seo.controller';
import { SeoService } from './seo.service';
import { ConfigService } from '@nestjs/config';
import { HttpService } from '@nestjs/axios';
import { of } from 'rxjs';

describe('SeoController', () => {
  let controller: SeoController;
  let service: SeoService;

  const mockSeoOutput = {
    title: 'Test Product Title',
    meta_description: 'Test meta description for the product',
    h1: 'Test Product',
    description: 'Test description content',
    bullets: ['Feature 1', 'Feature 2', 'Feature 3', 'Feature 4'],
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [SeoController],
      providers: [
        SeoService,
        {
          provide: ConfigService,
          useValue: {
            get: jest.fn((key: string) => {
              const config = {
                FLOWISE_BASE_URL: 'http://localhost:3000',
                FLOWISE_API_KEY: 'test-key',
                FLOWISE_CHATFLOW_ID: 'test-flow-id',
              };
              return config[key];
            }),
          },
        },
        {
          provide: HttpService,
          useValue: {
            post: jest.fn(() => of({ data: mockSeoOutput })),
          },
        },
      ],
    }).compile();

    controller = module.get<SeoController>(SeoController);
    service = module.get<SeoService>(SeoService);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  describe('POST /api/generate-seo-sync', () => {
    it('should generate SEO description', async () => {
      jest.spyOn(service, 'generateSeoSync').mockResolvedValue(mockSeoOutput);

      const result = await controller.generateSeoSync({
        product_name: 'Test Product',
        category: 'Electronics',
        keywords: 'test, product, buy',
      });

      expect(result.success).toBe(true);
      expect(result.data).toEqual(mockSeoOutput);
    });
  });
});
