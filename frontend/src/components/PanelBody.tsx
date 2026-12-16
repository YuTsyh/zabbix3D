import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';

/** Retain collapsed content only during its exit. Reopening reverses the same transition. */
export function usePanelBody(open: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const [retained, setRetained] = useState(open);
  useLayoutEffect(() => {
    if (open) {
      setRetained(true);
      return;
    }
    const animations = ref.current?.getAnimations?.() ?? [];
    if (!animations.length) {
      setRetained(false);
      return;
    }
    let cancelled = false;
    void Promise.allSettled(animations.map(a => a.finished)).then(() => {
      if (!cancelled) setRetained(false);
    });
    return () => { cancelled = true; };
  }, [open]);
  return { present: open || retained, props: { ref, inert: !open, className: 'panel-body' } };
}

export function PanelBody({ open, children }: { open: boolean; children: ReactNode }) {
  const body = usePanelBody(open);
  return body.present ? <div {...body.props}><div>{children}</div></div> : null;
}
