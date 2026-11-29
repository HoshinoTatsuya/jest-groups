/** The coverage summary by four metrics, as istanbul `FileCoverage.toSummary()`. */
export interface CoverageSummary {
  readonly statements: { readonly total: number; readonly covered: number; readonly pct: number };
  readonly branches: { readonly total: number; readonly covered: number; readonly pct: number };
  readonly lines: { readonly total: number; readonly covered: number; readonly pct: number };
  readonly functions: { readonly total: number; readonly covered: number; readonly pct: number };
}
