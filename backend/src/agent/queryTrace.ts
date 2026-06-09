export interface QueryTraceStep {
  step: number;
  sql: string;
  rowCount: number;
  intent?: string;
  business_logic?: string;
}

export interface AnalysisFinding {
  id: string;
  title: string;
  summary: string;
  evidence_sql_step: number;
  evidence_metrics?: Record<string, unknown>;
  severity?: string;
}
