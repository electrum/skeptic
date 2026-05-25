import type { SkepticApi } from "../shared/types";

declare global {
  interface LocalFontData {
    family: string;
    fullName: string;
    postscriptName: string;
    style: string;
  }

  interface Window {
    skeptic: SkepticApi;
    queryLocalFonts?: () => Promise<LocalFontData[]>;
  }
}

export {};
