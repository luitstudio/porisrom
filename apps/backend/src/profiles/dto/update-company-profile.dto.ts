import { IsArray, IsOptional, IsString, MaxLength, MinLength } from "class-validator";

export class UpdateCompanyProfileDto {
  @IsOptional() @IsString() @MaxLength(160) name?: string;
  @IsOptional() @IsString() @MaxLength(160) contactPerson?: string;
  @IsOptional() @IsString() @MaxLength(100) businessCategory?: string;
  @IsOptional() @IsString() @MaxLength(100) hiringPurpose?: string;
  @IsOptional() @IsString() @MaxLength(2048) websiteUrl?: string;
  @IsOptional() @IsString() @MaxLength(100) district?: string;
  @IsOptional()
  @IsString()
  @MaxLength(32)
  phone?: string;
  @MinLength(1)
  companyName!: string;

  @IsOptional()
  @IsString()
  logoUrl?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  about?: string;

  @IsOptional()
  @IsString()
  address?: string;

  @IsOptional()
  @IsString()
  state?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  categoryIds?: string[];
}
