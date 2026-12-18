"use client";

import { useActionState, useState } from "react";
import { Eye, EyeOff } from "lucide-react";

import { login, type LoginState } from "./actions";

const initialState: LoginState = {};

export function LoginForm() {
  const [state, formAction, isPending] = useActionState(login, initialState);
  const [showPassword, setShowPassword] = useState(false);

  return (
    <form action={formAction} className="admin-login-form">
      <div className="admin-login-field">
        <label htmlFor="email">
          Email Address
        </label>
        <input
          id="email"
          name="email"
          type="email"
          autoComplete="email"
          placeholder="you@example.com"
          required
          disabled={isPending}
          aria-invalid={Boolean(state.error)}
        />
      </div>

      <div className="admin-login-field">
        <label htmlFor="password">
          Password
        </label>
        <div className="admin-login-password"><input
          id="password"
          name="password"
          type={showPassword ? "text" : "password"}
          autoComplete="current-password"
          placeholder="••••••••"
          required
          disabled={isPending}
          aria-invalid={Boolean(state.error)}
        /><button type="button" className="admin-login-visibility" aria-label={showPassword ? "Hide password" : "Show password"} aria-pressed={showPassword} onClick={() => setShowPassword(!showPassword)} disabled={isPending}>{showPassword ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}</button></div>
      </div>

      {state.error && (
        <p className="admin-login-error" role="alert">
          {state.error}
        </p>
      )}

      <button
        type="submit"
        disabled={isPending}
        className="admin-login-submit"
      >
        {isPending ? "Logging in…" : "Login"}
      </button>
    </form>
  );
}
