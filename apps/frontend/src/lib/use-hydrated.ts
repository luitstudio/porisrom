"use client";

import * as React from "react";

const subscribe = () => () => {};

/**
 * False until React controls the page. A form submitted earlier would fall back to a native GET and put what was
 * typed in the address bar, so forms with personal data stay disabled until this is true.
 */
export function useHydrated() {
  return React.useSyncExternalStore(subscribe, () => true, () => false);
}
