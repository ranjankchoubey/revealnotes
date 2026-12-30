import { createContext } from "react";
import type { PageSourceOpener } from "../../render/assets";

/**
 * Where canvases get pictures of PDF pages: the app opens the note's own PDF (render/pdf.ts); an exported lesson
 * page supplies the pictures it carries (render/pictures.ts). null = pages stay plain paper.
 */
export const PageSourceContext = createContext<PageSourceOpener | null>(null);
