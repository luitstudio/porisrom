"use client";

import * as React from "react";
import { Eye, EyeOff } from "lucide-react";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type PasswordFieldProps = Omit<React.ComponentProps<typeof Input>, "type" | "id" | "name"> & { label: string; hint?: string };

/** Password input with a show/hide control, shared by every authentication step. */
export function PasswordField({ label, hint, ...input }: PasswordFieldProps) {
  const [visible, setVisible] = React.useState(false);
  return (
    <div className="grid gap-2">
      <Label htmlFor="password">{label}</Label>
      <div className="relative">
        <Input {...input} id="password" name="password" type={visible ? "text" : "password"} className="h-12 rounded-xl px-4 pr-13 text-base md:text-base" />
        <button type="button" onClick={() => setVisible(value => !value)} aria-label={visible ? "Hide password" : "Show password"}
          className="absolute inset-y-0 right-1 my-auto flex size-10 items-center justify-center rounded-lg text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50">
          {visible ? <EyeOff className="size-4.5" aria-hidden="true" /> : <Eye className="size-4.5" aria-hidden="true" />}
        </button>
      </div>
      {hint && <p id="password-hint" className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}
