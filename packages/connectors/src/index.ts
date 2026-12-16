import { AdapterRegistry } from "./registry.js";
import { figmaAdapter } from "./adapters/figma.js";
import { amplitudeAdapter } from "./adapters/amplitude.js";
import { tableauAdapter } from "./adapters/tableau.js";
import { googleSheetsAdapter } from "./adapters/google-sheets.js";

export * from "./types.js";
export { AdapterRegistry } from "./registry.js";
export {
  figmaAdapter,
  FIGMA_DEFAULT_SCOPES,
  figmaOAuth,
  FigmaApiError,
  parseFigmaFileKey,
  parseFlows,
  parseFrames,
} from "./adapters/figma.js";
export type { FigmaFile, FigmaNode } from "./adapters/figma.js";
export { amplitudeAdapter } from "./adapters/amplitude.js";
export { createTableauAdapter, normalizeServerUrl, tableauAdapter, TABLEAU_API_VERSION } from "./adapters/tableau.js";

export {
  createGoogleSheetsAdapter,
  googleOAuth,
  googleSheetsAdapter,
  GOOGLE_SHEETS_SCOPES,
  parseSpreadsheetId,
} from "./adapters/google-sheets.js";
export { readXlsx, type WorkbookTab } from "./xlsx.js";

/** Default registry with all built-in adapters. */
export function createRegistry() {
  return new AdapterRegistry().register(figmaAdapter).register(amplitudeAdapter).register(tableauAdapter).register(googleSheetsAdapter);
}
