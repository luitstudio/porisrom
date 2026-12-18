import { BadRequestException } from "@nestjs/common";

/** Normalize Indian national numbers and international numbers to E.164 form. */
export function normalizePhoneNumber(value: string): string {
  const trimmed = value.trim();
  if (!/^[+\d\s().-]+$/.test(trimmed)) throw new BadRequestException("Enter a valid phone number");
  const compact = trimmed.replace(/[\s().-]/g, "");
  const normalized = /^\d{10}$/.test(compact) ? `+91${compact}` : compact;
  if (!/^\+[1-9]\d{7,14}$/.test(normalized)) throw new BadRequestException("Enter a valid phone number with country code");
  return normalized;
}
