'use client';

import * as React from 'react';

/**
 * Focus handling for sheets and dialogs that open from state rather than from
 * a Radix trigger: Radix gives focus back only to its own trigger (else to the
 * body), so keyboard users would lose their place. Spread the result on the
 * `SheetContent` / `DialogContent`: it gives focus back to the control that
 * opened it, when it's still there, else to `fallback()` (the row the opener
 * was in, re-rendered or moved). `focusFirst: false` focuses the panel itself
 * instead of its first field, so opening an existing record doesn't select
 * its title, ready to be typed over.
 */
export function useReturnFocus({ focusFirst = true, fallback }: { focusFirst?: boolean; fallback?: () => HTMLElement | null } = {}) {
  const opener = React.useRef<HTMLElement | null>(null);
  return {
    onOpenAutoFocus: (event: Event) => {
      opener.current = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
      if (focusFirst) return;
      event.preventDefault();
      if (event.currentTarget instanceof HTMLElement) event.currentTarget.focus();
    },
    onCloseAutoFocus: (event: Event) => {
      const el = opener.current?.isConnected ? opener.current : (fallback?.() ?? null);
      opener.current = null;
      if (!el) return;
      event.preventDefault();
      el.focus();
    },
  };
}
