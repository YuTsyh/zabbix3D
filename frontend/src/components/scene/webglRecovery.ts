// Restore at most once for a lost canvas, and cancel recovery when that
// canvas is replaced or the room view unmounts.
export function watchWebglLoss(canvas: HTMLCanvasElement, recover: () => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let scheduled = false;
  const onLost = (event: Event) => {
    event.preventDefault();
    if (scheduled) return;
    scheduled = true;
    timer = setTimeout(recover, 250);
  };
  canvas.addEventListener('webglcontextlost', onLost);
  return () => {
    canvas.removeEventListener('webglcontextlost', onLost);
    if (timer !== undefined) clearTimeout(timer);
  };
}
