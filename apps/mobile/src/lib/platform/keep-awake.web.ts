/** Web: the Screen Wake Lock API (Safari 16.4+), re-acquired when the page becomes visible again. */
export async function keepAwake(): Promise<() => void> {
  const nav = typeof navigator !== 'undefined' ? (navigator as Navigator & { wakeLock?: { request(t: 'screen'): Promise<{ release(): Promise<void> }> } }) : null;
  if (!nav?.wakeLock) return () => undefined;
  let lock: { release(): Promise<void> } | null = null;
  let active = true;
  const acquire = async () => {
    try {
      lock = await nav.wakeLock!.request('screen');
    } catch {
      lock = null;
    }
  };
  const onVisible = () => {
    if (active && document.visibilityState === 'visible') void acquire();
  };
  await acquire();
  document.addEventListener('visibilitychange', onVisible);
  return () => {
    active = false;
    document.removeEventListener('visibilitychange', onVisible);
    void lock?.release().catch(() => undefined);
  };
}
