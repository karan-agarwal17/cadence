/** Tiny pub/sub so screens re-read when a table they show changes. */
export type TableName = 'profiles' | 'plans' | 'workouts' | 'activities' | 'import_drafts' | 'sync_state';

type Listener = (tables: ReadonlySet<TableName>) => void;

export class ChangeBus {
  private listeners = new Set<Listener>();
  private localWriteListeners = new Set<() => void>();

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Called when the user changes synced data; the sync engine listens to push it. */
  onLocalWrite(listener: () => void): () => void {
    this.localWriteListeners.add(listener);
    return () => this.localWriteListeners.delete(listener);
  }

  emit(tables: TableName[], opts: { local?: boolean } = {}): void {
    const set = new Set(tables);
    this.listeners.forEach((l) => l(set));
    if (opts.local) this.localWriteListeners.forEach((l) => l());
  }
}
