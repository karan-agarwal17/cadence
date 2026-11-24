/** Web: React Native's Alert is a no-op in browsers, so use the browser's dialogs. */
export function confirm(opts: { title: string; message?: string; confirmLabel: string; cancelLabel?: string; destructive?: boolean }): Promise<boolean> {
  return Promise.resolve(window.confirm(opts.message ? `${opts.title}\n\n${opts.message}` : opts.title));
}

export function notify(title: string, message?: string): void {
  window.alert(message ? `${title}\n\n${message}` : title);
}
