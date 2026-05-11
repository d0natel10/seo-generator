import { Controller, Post, Body, Res, HttpStatus, ValidationPipe } from '@nestjs/common';
import { Response } from 'express';
import { SeoService } from './seo.service';
import { GenerateSeoDto } from './dto/generate-seo.dto';

@Controller('api')
export class SeoController {
  constructor(private readonly seoService: SeoService) {}

  @Post('generate-seo')
  async generateSeo(
    @Body(new ValidationPipe({ transform: true, whitelist: true })) dto: GenerateSeoDto,
    @Res() res: Response,
  ) {
    res.setHeader('Content-Type', 'application/x-ndjson');
    res.setHeader('Transfer-Encoding', 'chunked');
    res.setHeader('X-Accel-Buffering', 'no');

    try {
      const stream = await this.seoService.generateSeoStream(dto);

      const reader = stream.getReader();
      const pump = async (): Promise<void> => {
        const { done, value } = await reader.read();
        if (done) {
          res.end();
          return;
        }
        res.write(value);
        return pump();
      };

      await pump();

    } catch (error) {
      if (!res.headersSent) {
        res.status(error.status || HttpStatus.INTERNAL_SERVER_ERROR).json({
          success: false,
          error: error.message,
          code: error.code || 'GENERATION_ERROR',
          timestamp: new Date().toISOString(),
          request: { product_name: dto.product_name, category: dto.category },
        });
        return;
      }

      res.write(JSON.stringify({
        event: 'error',
        error: error.message,
        isComplete: true,
      }) + '\n');
      res.end();
    }
  }

  @Post('generate-seo-sync')
  async generateSeoSync(
    @Body(new ValidationPipe({ transform: true })) dto: GenerateSeoDto,
  ) {
    const result = await this.seoService.generateSeoSync(dto);
    return { success: true, data: result };
  }
}
