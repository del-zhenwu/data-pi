const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isUuid(value: string) {
  return UUID_RE.test(value);
}

export function formatTaskSummary(row: Record<string, any>) {
  return {
    id: row.public_id,
    business_goal: row.business_goal,
    db_url: row.db_url,
    connector_id: row.connector_id,
    connector_name: row.connector_name ?? null,
    created_at: row.created_at,
    status: row.status,
  };
}

function parseQueryTraceFromConclusion(conclusion?: string) {
  if (!conclusion) return [];
  try {
    const parsed = JSON.parse(conclusion);
    return Array.isArray(parsed?.queryTrace) ? parsed.queryTrace : [];
  } catch {
    return [];
  }
}

export function formatTaskDetail(row: Record<string, any>) {
  const summary = formatTaskSummary(row);
  const agentResult = row.sql_query
    ? {
        taskId: row.public_id,
        sql: row.sql_query,
        data: row.result_data || [],
        conclusion: row.conclusion || '',
        logs: row.agent_logs || [],
        queryTrace: parseQueryTraceFromConclusion(row.conclusion),
      }
    : null;

  return { ...summary, result: agentResult };
}

export function taskLookupClause(ref: string) {
  if (isUuid(ref)) {
    return { sql: 't.public_id = $1', value: ref };
  }

  const numericId = Number(ref);
  if (Number.isFinite(numericId) && numericId > 0) {
    return { sql: 't.id = $1', value: numericId };
  }

  return null;
}
