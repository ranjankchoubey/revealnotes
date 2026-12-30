import type { XDocument } from "../../format/types";

export interface DecodeRequest {
  id: number;
  name: string;
  bytes: Uint8Array;
}

export type DecodeResponse =
  | { id: number; ok: true; doc: XDocument }
  | { id: number; ok: false; code: string | null; message: string };
