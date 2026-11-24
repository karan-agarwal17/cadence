import Storage from 'expo-sqlite/kv-store';

/** iOS: SQLite-backed key-value store keeps the session across launches, offline included. */
export const authStorage = Storage;
