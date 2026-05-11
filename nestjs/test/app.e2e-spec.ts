import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import * as request from 'supertest';
import { AppModule } from './../src/app.module';

describe('SEO Generator (e2e)', () => {
  let app: INestApplication;

  beforeEach(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    await app.init();
  });

  it('/api/generate-seo-sync (POST) - should validate input', () => {
    return request(app.getHttpServer())
      .post('/api/generate-seo-sync')
      .send({})
      .expect(400);
  });

  afterAll(async () => {
    await app.close();
  });
});
