import { Transform } from "class-transformer";
import { IsBoolean, IsIn, IsString, MaxLength, MinLength } from "class-validator";

export class ActivateAccountDto {
  @Transform(({ value }) => (typeof value === "string" ? value.trim() : value))
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  name!: string;

  @IsIn(["freelancer", "client"])
  role!: "freelancer" | "client";

  @IsBoolean()
  acceptedTerms!: boolean;
}
