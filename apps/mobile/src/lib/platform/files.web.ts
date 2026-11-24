export interface PickedFile {
  uri: string;
  name: string;
  size: number | null;
  webFile?: Blob;
}

async function blob(f: PickedFile): Promise<Blob> {
  if (f.webFile) return f.webFile;
  return (await fetch(f.uri)).blob();
}

export async function readBytes(f: PickedFile): Promise<Uint8Array> {
  return new Uint8Array(await (await blob(f)).arrayBuffer());
}

export async function readText(f: PickedFile): Promise<string> {
  return (await blob(f)).text();
}
