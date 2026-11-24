import { File } from 'expo-file-system';

/** A file chosen with expo-document-picker. On the web it also carries the browser File. */
export interface PickedFile {
  uri: string;
  name: string;
  size: number | null;
  webFile?: Blob;
}

export async function readBytes(f: PickedFile): Promise<Uint8Array> {
  return new Uint8Array(await new File(f.uri).arrayBuffer());
}

export async function readText(f: PickedFile): Promise<string> {
  return new File(f.uri).text();
}
