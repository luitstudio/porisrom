import { IsString, MaxLength, MinLength } from "class-validator";

export class GoogleAuthDto {
  @IsString()
  @MinLength(1)
  idToken!: string;
}

/** Connects a verified Google identity to an existing password account during sign-in. */
export class GoogleConnectDto {
  @IsString()
  @MinLength(1)
  @MaxLength(2048)
  challenge!: string;

  @IsString()
  @MinLength(1)
  password!: string;
}

export class GoogleLinkDto extends GoogleAuthDto {
  @IsString()
  @MinLength(1)
  linkIntentNonce!: string;
}
