import { IsBoolean, IsEmail, IsIn, IsOptional, MaxLength, MinLength } from "class-validator";

export class SignupDto {
  @IsEmail()
  email!: string;

  // bcrypt only reads the first 72 bytes.
  @MinLength(8)
  @MaxLength(72)
  password!: string;

  // Omitted by the marketplace, which captures these after sign-in through POST /auth/activate.
  @IsOptional()
  @MinLength(1)
  name?: string;

  @IsOptional()
  @IsIn(["freelancer", "client"])
  role?: "freelancer" | "client";

  @IsOptional()
  @IsBoolean()
  acceptedTerms?: boolean;
}
