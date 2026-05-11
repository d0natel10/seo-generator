import { IsString, IsNotEmpty, IsOptional, MaxLength, MinLength } from 'class-validator';

export class GenerateSeoDto {
  @IsString()
  @IsNotEmpty()
  @MinLength(3)
  @MaxLength(200)
  product_name: string;

  @IsString()
  @IsNotEmpty()
  @MinLength(2)
  @MaxLength(100)
  category: string;

  @IsString()
  @IsOptional()
  @MaxLength(500)
  keywords?: string;
}

export interface SeoOutput {
  title: string;
  meta_description: string;
  h1: string;
  description: string;
  bullets: string[];
}
