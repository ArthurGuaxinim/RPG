export function createFrameScheduler(callback, requestFrame = requestAnimationFrame,
  cancelFrame = cancelAnimationFrame) {
  let pendingFrame = null;
  return {
    schedule() {
      if (pendingFrame !== null) return false;
      pendingFrame = requestFrame(() => {
        pendingFrame = null;
        callback();
      });
      return true;
    },
    cancel() {
      if (pendingFrame === null) return false;
      cancelFrame(pendingFrame);
      pendingFrame = null;
      return true;
    }
  };
}
