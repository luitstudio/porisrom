# UI and responsive audit

## Status: BLOCKED

The public hero source now uses an alpha WebP people layer (`apps/frontend/public/images/landing/hero-people-cutout.webp`, 1672×941, 256,204 bytes) over a continuous gradient, which removes the opaque-sky rectangle by construction. Its navbar hero variant retains existing routes/dropdown behavior.

No rendered browser verification could be completed: Next dev could not open the locked frontend `next-env.d.ts`. Therefore no screenshot, console, network, mobile interaction, overflow, keyboard-navigation, or breakpoint claim is made for 1920 through 360px.

Release requirement: resolve the lock, start a clean isolated local stack, exercise all listed widths/interactions, capture browser console/network results, and attach screenshots under the audit artifact directory.
