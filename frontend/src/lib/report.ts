export interface ChartConfig {
  type?: string;
  labelColumn?: string;
  valueColumn?: string;
  title?: string;
  limit?: number;
}

export interface ChartRow {
  label: string;
  value: number;
  pct: number;
}

const DEFAULT_CHART_LIMIT = 10;
const MAX_CHART_LIMIT = 50;
const DEFAULT_METRIC_CARD_LIMIT = 4;
const DATA_PREVIEW_LIMIT = 5;

export const toNumber = (value: unknown) => {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value.replace(/,/g, ''));
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
};

export const formatMetric = (value: number) => {
  if (Math.abs(value) >= 1000000) return `${(value / 1000000).toFixed(1)}M`;
  if (Math.abs(value) >= 1000) return `${(value / 1000).toFixed(1)}K`;
  return Number.isInteger(value) ? String(value) : value.toFixed(2);
};

export interface AgentReasoning {
  business_understanding?: string;
  confidence?: string;
  limitations?: string;
}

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

export function parseConclusionPayload(conclusion?: string) {
  if (!conclusion) return null;
  try {
    return JSON.parse(conclusion);
  } catch {
    return null;
  }
}

export function parseChartConfig(conclusion?: string): ChartConfig | null {
  const parsed = parseConclusionPayload(conclusion);
  return parsed?.chartConfig || null;
}

export function parseAgentReasoning(conclusion?: string): AgentReasoning | null {
  const parsed = parseConclusionPayload(conclusion);
  return parsed?.reasoning || null;
}

export function parseAnalysisPlan(conclusion?: string) {
  const parsed = parseConclusionPayload(conclusion);
  return typeof parsed?.analysis_plan === 'string' ? parsed.analysis_plan : '';
}

export function parseFindings(conclusion?: string): AnalysisFinding[] {
  const parsed = parseConclusionPayload(conclusion);
  return Array.isArray(parsed?.findings) ? parsed.findings : [];
}

export function parseQueryTraceFromLogs(logs: string[]): QueryTraceStep[] {
  const steps: QueryTraceStep[] = [];
  let pendingIntent = '';
  let pendingLogic = '';

  for (let i = 0; i < logs.length; i++) {
    const line = logs[i];
    if (line.startsWith('[推理] execute_sql:')) {
      pendingIntent = line.replace('[推理] execute_sql:', '').trim();
      continue;
    }
    if (line.startsWith('[SQL逻辑]')) {
      pendingLogic = line.replace('[SQL逻辑]', '').trim();
      continue;
    }
    if (!line.startsWith('Executing SQL:')) continue;

    const sql = line.replace(/^Executing SQL:\s*/, '').trim();
    let rowCount = 0;
    const next = logs[i + 1];
    if (next?.startsWith('Execution successful')) {
      const match = next.match(/Retrieved (\d+) rows/);
      if (match) rowCount = Number(match[1]);
    }

    steps.push({
      step: steps.length + 1,
      sql,
      rowCount,
      intent: pendingIntent || undefined,
      business_logic: pendingLogic || undefined,
    });
    pendingIntent = '';
    pendingLogic = '';
  }

  return steps;
}

export function parseQueryTrace(
  conclusion?: string,
  resultTrace?: QueryTraceStep[],
  logs?: string[]
): QueryTraceStep[] {
  if (resultTrace?.length) return resultTrace;
  const parsed = parseConclusionPayload(conclusion);
  if (Array.isArray(parsed?.queryTrace) && parsed.queryTrace.length) {
    return parsed.queryTrace as QueryTraceStep[];
  }
  if (logs?.length) return parseQueryTraceFromLogs(logs);
  return [];
}

export function parseConclusionText(conclusion?: string) {
  if (!conclusion) return '';
  try {
    const parsed = JSON.parse(conclusion);
    return parsed.text || conclusion;
  } catch {
    return conclusion;
  }
}

function normalizeHeading(value: string) {
  return value
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '')
    .trim();
}

function isTableLikeLine(line: string) {
  const trimmed = line.trim();
  if (!trimmed) return false;
  const pipeCount = (trimmed.match(/\|/g) || []).length;
  return pipeCount >= 2 && (trimmed.startsWith('|') || /\|\s*[-:]+\s*\|/.test(trimmed));
}

const INSIGHT_HEADING_KEYS = ['关键洞察', 'keyinsights', 'insights', '分析结论', 'narrativeinsight'];

const SPECULATIVE_PATTERNS = [
  /可能/,
  /也许/,
  /或许/,
  /推测/,
  /猜测/,
  /想必/,
  /建议进一步/,
  /建议核查/,
  /值得关注/,
  /说明该项目/,
  /经历了/,
  /可能源于/,
  /可能为/,
  /活跃度较高/,
  /开发活跃度/,
  /业务价值/,
  /代码质量/,
  /大规模.{0,8}(开发|迁移|重构)/,
  /位居第[一二三四五六七八九十\d]/,
  /🥇|🥈|🥉/,
  /遥遥领先/,
  /紧随其后/,
  /位列第/,
];

function isSpeculativeLine(line: string) {
  const trimmed = line.trim();
  if (!trimmed) return false;
  if (/^[-*•]\s/.test(trimmed) || /^#{1,3}\s/.test(trimmed)) {
    return SPECULATIVE_PATTERNS.some(pattern => pattern.test(trimmed));
  }
  return SPECULATIVE_PATTERNS.some(pattern => pattern.test(trimmed));
}

function isChartRankingRestatement(line: string) {
  const trimmed = line.trim();
  if (!/^[-*•]\s/.test(trimmed)) return false;
  return /(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?[KkMm]?)\s*行/.test(trimmed)
    && /(第一|第二|第三|Top|top|排名第|位列)/.test(trimmed);
}

const FIELD_MENTION_PATTERNS: Array<{ pattern: RegExp; columns: string[] }> = [
  { pattern: /开发者|developer/i, columns: ['developerName', 'developer', 'author'] },
  { pattern: /提交|commit/i, columns: ['commitCount', 'commits', 'commit_count'] },
  { pattern: /删除行|linesDeleted/i, columns: ['linesDeleted', 'lines_deleted'] },
];

function mentionsUnsupportedFields(line: string, resultColumns: string[]) {
  const columnSet = new Set(resultColumns.map(col => col.toLowerCase()));
  return FIELD_MENTION_PATTERNS.some(({ pattern, columns }) => {
    if (!pattern.test(line)) return false;
    return !columns.some(col => columnSet.has(col.toLowerCase()));
  });
}

function isRedundantInsightHeading(line: string) {
  const trimmed = line.trim();
  if (!/^#{1,3}\s/.test(trimmed)) return false;
  const heading = normalizeHeading(
    trimmed.replace(/^#{1,3}\s+/, '').replace(/[:：]+$/g, '')
  );
  return INSIGHT_HEADING_KEYS.some(
    key => heading === key || heading.startsWith(key) || key.startsWith(heading)
  );
}

export function prepareNarrativeText(
  text: string,
  options?: { stripTables?: boolean; stripUnsupported?: boolean; chartTitle?: string; resultColumns?: string[] }
) {
  if (!text?.trim()) return '';

  let cleaned = text.trim();
  if (!options?.stripTables && !options?.stripUnsupported) return cleaned;

  cleaned = cleaned.replace(/\n?\|[^\n]+\|\n\|[-:\s|]+\|\n(?:\|[^\n]+\|\n?)+/g, '\n');
  cleaned = cleaned.replace(/(?:\|[^|\n]+)+\|\s*(?:\|[-:\s|]+)+(?:\|[^|\n]*)+/g, '\n');

  const chartTitleKey = options.chartTitle ? normalizeHeading(options.chartTitle) : '';

  cleaned = cleaned
    .split('\n')
    .filter(line => {
      const trimmed = line.trim();
      if (!trimmed) return true;
      if (options?.stripTables && isTableLikeLine(trimmed)) return false;
      if (options?.stripTables && /^以下是.*汇总统计/.test(trimmed)) return false;
      if (options?.stripTables && /^取前\s*\d+\s*名/.test(trimmed)) return false;
      if (options?.stripTables && isRedundantInsightHeading(trimmed)) return false;
      if (options?.stripUnsupported && isSpeculativeLine(trimmed)) return false;
      if (options?.stripUnsupported && isChartRankingRestatement(trimmed)) return false;
      if (
        options?.stripUnsupported &&
        options.resultColumns?.length &&
        mentionsUnsupportedFields(trimmed, options.resultColumns)
      ) {
        return false;
      }
      if (chartTitleKey && /^#{1,3}\s/.test(trimmed)) {
        const heading = normalizeHeading(trimmed.replace(/^#{1,3}\s+/, ''));
        if (heading && (heading.includes(chartTitleKey) || chartTitleKey.includes(heading))) {
          return false;
        }
      }
      return true;
    })
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return cleaned;
}

function sanitizeReasoning(reasoning: AgentReasoning | null): AgentReasoning | null {
  if (!reasoning) return null;
  const sanitize = (value?: string) => {
    if (!value?.trim()) return '';
    return prepareNarrativeText(value, { stripUnsupported: true });
  };
  const cleaned = {
    business_understanding: sanitize(reasoning.business_understanding),
    confidence: sanitize(reasoning.confidence),
    limitations: sanitize(reasoning.limitations),
  };
  if (!cleaned.business_understanding && !cleaned.confidence && !cleaned.limitations) {
    return null;
  }
  return cleaned;
}

export function getNarrativeDisplay(
  conclusion?: string,
  options?: {
    hasChartData?: boolean;
    hasStructuredFindings?: boolean;
    chartTitle?: string;
    resultColumns?: string[];
  }
) {
  const raw = parseConclusionText(conclusion);
  const text = prepareNarrativeText(raw, {
    stripTables: Boolean(options?.hasChartData),
    stripUnsupported: !options?.hasStructuredFindings,
    chartTitle: options?.chartTitle,
    resultColumns: options?.resultColumns,
  });

  return {
    raw,
    text,
    isEmpty: !text,
    usedFallback: Boolean(options?.hasChartData && raw && !text),
    strippedUnsupported: Boolean(raw && raw !== text),
  };
}

export { sanitizeReasoning };

function parseLimitFromTitle(title?: string): number | null {
  if (!title) return null;
  const match = title.match(/top\s*(\d+)|前\s*(\d+)|前(\d+)|(\d+)\s*名/i);
  if (!match) return null;
  const value = Number(match[1] || match[2] || match[3] || match[4]);
  return Number.isFinite(value) && value > 0 ? value : null;
}

export function resolveChartLimit(config: ChartConfig | null, dataLength: number) {
  if (dataLength <= 0) return 0;

  let limit = DEFAULT_CHART_LIMIT;
  if (typeof config?.limit === 'number' && config.limit > 0) {
    limit = config.limit;
  } else {
    const fromTitle = parseLimitFromTitle(config?.title);
    if (fromTitle) limit = fromTitle;
  }

  return Math.min(Math.max(1, limit), MAX_CHART_LIMIT, dataLength);
}

function resolveChartKeys(data: any[], config: ChartConfig | null) {
  if (!data.length) return { labelKey: null as string | null, numericKey: null as string | null };

  const keys = Object.keys(data[0]);
  let labelKey = config?.labelColumn;
  let numericKey = config?.valueColumn;

  if (labelKey && !(labelKey in data[0])) labelKey = undefined;
  if (numericKey && !(numericKey in data[0])) numericKey = undefined;

  if (!labelKey || !numericKey) {
    const preferredLabel = keys.find(key =>
      ['issue', 'name', 'category', 'projectName', 'developerName'].includes(key)
    );
    labelKey = labelKey || preferredLabel || keys.find(key => typeof data[0][key] === 'string') || keys[0];

    const preferredNumeric = keys.find(key =>
      ['affected_rows', 'count', 'cnt', 'total', 'value', 'total_lines_added', 'totalLinesAdded'].includes(key)
    );
    numericKey = numericKey || preferredNumeric || keys.find(key => toNumber(data[0][key]) !== null);
  }

  if (!labelKey || !numericKey || !(labelKey in data[0]) || toNumber(data[0][numericKey]) === null) {
    return { labelKey: null, numericKey: null };
  }

  return { labelKey, numericKey };
}

export function getChartRows(data: any[], config: ChartConfig | null): ChartRow[] {
  if (!Array.isArray(data) || data.length === 0) return [];

  const { labelKey, numericKey } = resolveChartKeys(data, config);
  if (!labelKey || !numericKey) return [];

  const limit = resolveChartLimit(config, data.length);
  const rows = data.slice(0, limit).map((row, index) => ({
    label: String(row[labelKey] ?? `Row ${index + 1}`),
    value: toNumber(row[numericKey]) ?? 0,
  }));

  if (!rows.length) return [];

  const max = Math.max(...rows.map(row => row.value), 1);
  return rows.map(row => ({ ...row, pct: Math.max(4, (row.value / max) * 100) }));
}

export function getReportMetrics(data: any[], config: ChartConfig | null) {
  if (!Array.isArray(data) || data.length === 0) return [];

  const { numericKey } = resolveChartKeys(data, config);
  if (numericKey) {
    const topValue = toNumber(data[0]?.[numericKey]);
    if (topValue !== null) {
      return [{ key: numericKey, value: topValue }];
    }
  }

  const getNumericEntries = (row: Record<string, unknown>) =>
    Object.entries(row)
      .map(([key, value]) => ({ key, value: toNumber(value) }))
      .filter((entry): entry is { key: string; value: number } => entry.value !== null);

  return getNumericEntries(data[0]).slice(0, DEFAULT_METRIC_CARD_LIMIT);
}

export function getChartDisplayMeta(data: any[], config: ChartConfig | null) {
  const rows = getChartRows(data, config);
  const limit = resolveChartLimit(config, data.length);
  const source = config?.limit
    ? 'agent-limit'
    : parseLimitFromTitle(config?.title)
      ? 'agent-title'
      : config?.labelColumn
        ? 'agent-columns'
        : 'auto-detect';

  return {
    rows,
    limit,
    source,
    isEmpty: !Array.isArray(data) || data.length === 0,
    isUnchartable: !rows.length,
  };
}

export const DATA_PREVIEW_ROW_LIMIT = DATA_PREVIEW_LIMIT;
