import { Injectable, Logger, BadRequestException, GatewayTimeoutException, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HttpService } from '@nestjs/axios';
import { firstValueFrom, timeout, catchError, map } from 'rxjs';
import { AxiosError } from 'axios';
import { GenerateSeoDto, SeoOutput } from './dto/generate-seo.dto';

@Injectable()
export class SeoService {
  private readonly logger = new Logger(SeoService.name);
  private readonly flowiseBaseUrl: string;
  private readonly flowiseApiKey: string;
  private readonly chatflowId: string;
  private readonly REQUEST_TIMEOUT_MS = 25000;

  constructor(
    private readonly configService: ConfigService,
    private readonly httpService: HttpService,
  ) {
    this.flowiseBaseUrl = this.configService.get<string>('FLOWISE_BASE_URL')!;
    this.flowiseApiKey = this.configService.get<string>('FLOWISE_API_KEY')!;
    this.chatflowId = this.configService.get<string>('FLOWISE_CHATFLOW_ID')!;
  }

  async generateSeoStream(dto: GenerateSeoDto): Promise<ReadableStream<Uint8Array>> {
    const startTime = Date.now();
    this.logger.log(`[SEO] Запрос: "${dto.product_name}" | Категория: ${dto.category}`);

    const payload = {
      question: `Сгенерируй SEO для: ${dto.product_name}`,
      overrideConfig: {
        product_name: dto.product_name,
        category: dto.category,
        keywords: dto.keywords || `${dto.product_name}, ${dto.category}, купить`,
      },
      streaming: true,
    };

    try {
      const response$ = this.httpService.post(
        `${this.flowiseBaseUrl}/api/v1/prediction/${this.chatflowId}`,
        payload,
        {
          headers: {
            'Authorization': this.flowiseApiKey,
            'Content-Type': 'application/json',
          },
          responseType: 'stream',
          timeout: 0,
        }
      ).pipe(
        timeout(this.REQUEST_TIMEOUT_MS),
        catchError((err) => {
          this.handleStreamError(err, dto, startTime);
          throw err;
        }),
      );

      const response = await firstValueFrom(response$);
      return this.transformToStructuredStream(response.data, dto);

    } catch (error) {
      this.logger.error(`[SEO] Критическая ошибка: ${(error as Error).message}`);
      throw this.mapToHttpException(error);
    }
  }

  async generateSeoSync(dto: GenerateSeoDto): Promise<SeoOutput> {
    const startTime = Date.now();

    const payload = {
      question: `Сгенерируй SEO для: ${dto.product_name}`,
      overrideConfig: {
        product_name: dto.product_name,
        category: dto.category,
        keywords: dto.keywords || `${dto.product_name}, ${dto.category}, купить`,
      },
      streaming: false,
    };

    try {
      const { data } = await firstValueFrom(
        this.httpService.post(
          `${this.flowiseBaseUrl}/api/v1/prediction/${this.chatflowId}`,
          payload,
          {
            headers: { Authorization: this.flowiseApiKey },
          }
        ).pipe(
          timeout(this.REQUEST_TIMEOUT_MS),
          map((res) => res.data),
          catchError((err) => {
            this.handleSyncError(err, dto, startTime);
            throw err;
          }),
        )
      );

      return this.parseAndValidateResponse(data, dto);

    } catch (error) {
      throw this.mapToHttpException(error);
    }
  }

  private transformToStructuredStream(
    rawStream: NodeJS.ReadableStream,
    dto: GenerateSeoDto,
  ): ReadableStream<Uint8Array> {
    const decoder = new TextDecoder();
    const encoder = new TextEncoder();
    let buffer = '';

    return new ReadableStream({
      start: async (controller) => {
        rawStream.on('data', (chunk: Buffer) => {
          try {
            const text = decoder.decode(chunk, { stream: true });
            buffer += text;

            const lines = buffer.split('\n');
            buffer = lines.pop() || '';

            for (const line of lines) {
              const parsed = this.parseSseLine(line);
              if (parsed) {
                controller.enqueue(encoder.encode(JSON.stringify(parsed) + '\n'));
              }
            }
          } catch (err) {
            this.logger.warn(`[SEO] Ошибка парсинга чанка: ${(err as Error).message}`);
          }
        });

        rawStream.on('end', () => {
          if (buffer.trim()) {
            try {
              const final = this.parseSseLine(buffer);
              if (final) {
                controller.enqueue(encoder.encode(JSON.stringify(final) + '\n'));
              }
            } catch {
              // Игнорируем некритичный остаток
            }
          }
          controller.close();
        });

        rawStream.on('error', (err: Error) => {
          this.logger.error(`[SEO] Ошибка стрима Flowise: ${err.message}`);
          controller.error(new ServiceUnavailableException('Ошибка соединения с LLM-сервисом'));
        });
      },
    });
  }

  private parseSseLine(line: string): Record<string, unknown> | null {
    const dataMatch = line.match(/^data:\s*(.+)$/);
    if (!dataMatch) return null;

    try {
      const parsed = JSON.parse(dataMatch[1]);
      return {
        event: parsed.event || 'token',
        token: parsed.token || parsed.data || '',
        isComplete: parsed.event === 'end' || parsed.isComplete === true,
      };
    } catch {
      return { event: 'token', token: dataMatch[1], isComplete: false };
    }
  }

  private parseAndValidateResponse(raw: unknown, dto: GenerateSeoDto): SeoOutput {
    let text: string;

    if (typeof raw === 'string') {
      text = raw;
    } else if (raw && typeof raw === 'object') {
      const obj = raw as Record<string, unknown>;
      text = (obj.text as string) || JSON.stringify(obj);
    } else {
      throw new BadRequestException('Пустой или невалидный ответ от LLM');
    }

    text = text.trim();
    const jsonMatch = text.match(/```(?:json)?\s*([\s\S]*?)\s*```/) || text.match(/(\{[\s\S]*\})/);
    const jsonString = jsonMatch ? jsonMatch[1] : text;

    let parsed: unknown;
    try {
      parsed = JSON.parse(jsonString);
    } catch (parseErr) {
      this.logger.error(`[SEO] JSON parse failed. Raw: ${text.substring(0, 200)}`);
      throw new BadRequestException(
        `LLM вернул невалидный JSON. Ошибка: ${(parseErr as Error).message}. ` +
        `Попробуйте повторить запрос или изменить входные данные.`
      );
    }

    const result = parsed as Record<string, unknown>;

    const requiredFields = ['title', 'meta_description', 'h1', 'description', 'bullets'];
    const missing = requiredFields.filter((f) => !(f in result));
    if (missing.length > 0) {
      throw new BadRequestException(
        `Ответ LLM не содержит обязательных полей: ${missing.join(', ')}`
      );
    }

    if (!Array.isArray(result.bullets) || result.bullets.length < 3) {
      throw new BadRequestException('Поле "bullets" должно быть массивом из минимум 3 элементов');
    }

    const seo = result as SeoOutput;

    if (seo.title.length > 70) {
      this.logger.warn(`[SEO] Title превышает 70 символов: ${seo.title.length}`);
      seo.title = seo.title.substring(0, 67) + '...';
    }

    if (seo.meta_description.length > 170) {
      seo.meta_description = seo.meta_description.substring(0, 167) + '...';
    }

    this.logger.log(`[SEO] Успешно сгенерировано для "${dto.product_name}"`);

    return seo;
  }

  private handleStreamError(err: unknown, dto: GenerateSeoDto, startTime: number): void {
    const duration = Date.now() - startTime;

    if ((err as Error).name === 'TimeoutError') {
      this.logger.error(
        `[SEO] Таймаут ${this.REQUEST_TIMEOUT_MS}ms. Товар: "${dto.product_name}", длительность: ${duration}ms`
      );
    } else if (err instanceof AxiosError) {
      this.logger.error(
        `[SEO] Axios ошибка: ${err.code} | ${err.response?.status} | ${err.response?.data?.message || err.message}`
      );
    } else {
      this.logger.error(`[SEO] Неизвестная ошибка стрима: ${(err as Error).message}`);
    }
  }

  private handleSyncError(err: unknown, dto: GenerateSeoDto, startTime: number): void {
    this.handleStreamError(err, dto, startTime);
  }

  private mapToHttpException(error: unknown): Error {
    if (error instanceof BadRequestException) return error;
    if (error instanceof GatewayTimeoutException) return error;
    if (error instanceof ServiceUnavailableException) return error;

    if ((error as Error).name === 'TimeoutError') {
      return new GatewayTimeoutException(
        `LLM не ответил в течение ${this.REQUEST_TIMEOUT_MS}ms. Попробуйте позже или используйте менее сложный запрос.`
      );
    }

    if (error instanceof AxiosError) {
      if (error.code === 'ECONNREFUSED' || error.code === 'ENOTFOUND') {
        return new ServiceUnavailableException('Сервис Flowise недоступен');
      }
      if (error.response?.status === 429) {
        return new ServiceUnavailableException('Превышен лимит запросов к LLM. Повторите через минуту.');
      }
      if (error.response?.status && error.response.status >= 500) {
        return new ServiceUnavailableException('Внутренняя ошибка LLM-сервиса');
      }
    }

    if ((error as Error).message?.includes('empty')) {
      return new BadRequestException('LLM вернул пустой ответ. Проверьте входные данные.');
    }

    return new ServiceUnavailableException('Неизвестная ошибка генерации SEO');
  }
}
