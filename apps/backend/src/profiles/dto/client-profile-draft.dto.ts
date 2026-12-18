import { IsIn, IsOptional, IsString, MaxLength } from "class-validator";

export class ClientProfileDraftDto {
  @IsIn(["company", "individual"]) clientType!: "company" | "individual";
  @IsOptional() @IsString() @MaxLength(160) name?: string;
  @IsOptional() @IsString() @MaxLength(160) companyName?: string;
  @IsOptional() @IsString() @MaxLength(160) contactPerson?: string;
  @IsOptional() @IsString() @MaxLength(32) phone?: string;
  @IsOptional() @IsString() @MaxLength(500) address?: string;
  @IsOptional() @IsString() @MaxLength(100) state?: string;
  @IsOptional() @IsString() @MaxLength(100) district?: string;
  @IsOptional() @IsString() @MaxLength(100) businessCategory?: string;
  @IsOptional() @IsString() @MaxLength(100) hiringPurpose?: string;
  @IsOptional() @IsString() @MaxLength(2048) websiteUrl?: string;
}
