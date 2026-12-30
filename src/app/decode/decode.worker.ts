/** Decodes XNotes files off the main thread: unzipping and building stroke geometry for big notes takes seconds. */
import { decodeDocument } from "../../format/decode";
import { DecodeError } from "../../format/types";
import type { DecodeRequest, DecodeResponse } from "./protocol";

const scope = self as unknown as {
  onmessage: ((e: MessageEvent<DecodeRequest>) => void) | null;
  postMessage(message: DecodeResponse): void;
};

scope.onmessage = (e) => {
  const { id, name, bytes } = e.data;
  let reply: DecodeResponse;
  try {
    reply = { id, ok: true, doc: decodeDocument(name, bytes) };
  } catch (err) {
    reply = {
      id,
      ok: false,
      code: err instanceof DecodeError ? err.code : null,
      message: err instanceof Error ? err.message : String(err),
    };
  }
  scope.postMessage(reply);
};
