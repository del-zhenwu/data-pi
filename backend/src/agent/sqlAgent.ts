import { Agent, AgentTool } from '@earendil-works/pi-agent-core';
import { getApiProvider, Model, Api } from '@earendil-works/pi-ai';
import { Type } from '@sinclair/typebox';
import { createDBConnection } from '../db/index.js';
import type { AnalysisFinding, QueryTraceStep } from './queryTrace.js';

export interface SqlAgentResult {
  sql: string;
  data: any[];
  conclusion: string;
  logs: string[];
  queryTrace: QueryTraceStep[];
}

function parseTableNames(schema: string) {
  return [...schema.matchAll(/^Table:\s*(.+)$/gm)].map(match => match[1].trim());
}

export async function runSqlAgent(dbUrl: string, businessGoal: string, onProgress?: (msg: string) => void): Promise<SqlAgentResult> {
  const logs: string[] = [];
  const log = (msg: string) => {
    console.log(msg);
    logs.push(msg);
    if (onProgress) onProgress(msg);
  };

  const logToolReasoning = (toolName: string, args: Record<string, unknown>) => {
    if (typeof args.intent === 'string' && args.intent.trim()) {
      log(`[推理] ${toolName}: ${args.intent.trim()}`);
    }
    if (toolName === 'execute_sql' && typeof args.business_logic === 'string' && args.business_logic.trim()) {
      log(`[SQL逻辑] ${args.business_logic.trim()}`);
    }
    if (toolName === 'execute_sql' && typeof args.expected_outcome === 'string' && args.expected_outcome.trim()) {
      log(`[预期验证] ${args.expected_outcome.trim()}`);
    }
    if (toolName === 'submit_final_result' && typeof args.business_understanding === 'string' && args.business_understanding.trim()) {
      log(`[业务理解] ${args.business_understanding.trim()}`);
    }
    if (toolName === 'submit_final_result' && typeof args.confidence === 'string' && args.confidence.trim()) {
      log(`[置信度] ${args.confidence.trim()}`);
    }
    if (toolName === 'submit_final_result' && typeof args.limitations === 'string' && args.limitations.trim()) {
      log(`[局限] ${args.limitations.trim()}`);
    }
  };

  const normalizeIdentifier = (value: string) => {
    const unquoted = value.trim().replace(/^"+|"+$/g, '');
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(unquoted)) {
      throw new Error(`Invalid identifier: ${value}`);
    }
    return unquoted;
  };

  const quoteIdentifier = (value: string) => `"${normalizeIdentifier(value)}"`;

  const quoteTableName = (value: string) => value
    .trim()
    .split('.')
    .map(part => quoteIdentifier(part))
    .join('.');

  const assertReadOnlySql = (sql: string) => {
    const trimmed = sql.trim();
    const withoutComments = trimmed
      .replace(/--.*$/gm, '')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .trim();

    if (!/^(select|with)\b/i.test(withoutComments)) {
      throw new Error('Only read-only SELECT/WITH queries are allowed.');
    }

    const statements = withoutComments.split(';').map(s => s.trim()).filter(Boolean);
    if (statements.length > 1) {
      throw new Error('Multiple SQL statements are not allowed.');
    }

    const forbidden = /\b(insert|update|delete|drop|alter|create|truncate|grant|revoke|copy|call|do)\b/i;
    if (forbidden.test(withoutComments)) {
      throw new Error('Mutation or DDL statements are not allowed.');
    }
  };

  log('Connecting to database...');
  const db = await createDBConnection(dbUrl);
  
  try {
    const rawSchema = await db.getSchema();

    const model: Model<Api> = {
      id: process.env.AGENT_MODEL_ID || 'claude-sonnet-4-6',
      api: (process.env.AGENT_MODEL_API || 'openai-completions') as Api,
      provider: process.env.AGENT_MODEL_PROVIDER || 'openai',
      name: process.env.AGENT_MODEL_NAME || 'Claude Sonnet 4.6',
      baseUrl: process.env.OPENAI_BASE_URL || '',
      reasoning: false,
      input: ['text'],
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      contextWindow: 128000,
      maxTokens: 8192
    };

    const provider = getApiProvider(model.api);
    if (!provider) throw new Error('Provider not found');

    let finalSql = '';
    let finalData: any[] = [];
    let finalConclusion = '';
    let isDone = false;
    let sqlStep = 0;
    const queryTrace: QueryTraceStep[] = [];
    const tableNames = parseTableNames(rawSchema);

    const getSchemaTool: AgentTool = {
      name: 'get_schema',
      label: 'Get Schema',
      description: 'Get the database schema to understand available tables and columns.',
      parameters: Type.Object({}),
      execute: async () => {
        log(`Retrieving schema...`);
        return {
          content: [{ type: 'text', text: rawSchema }],
          details: { success: true }
        };
      }
    };

    const listTablesTool: AgentTool = {
      name: 'list_tables',
      label: 'List Tables',
      description: 'List all tables available in the database before planning cross-table business analysis.',
      parameters: Type.Object({
        intent: Type.String({ description: 'Why you need the table inventory now.' }),
      }),
      execute: async (_toolCallId, params: any) => {
        log(`Listing tables (${tableNames.length}): ${tableNames.join(', ') || 'none'}`);
        return {
          content: [{ type: 'text', text: JSON.stringify(tableNames, null, 2) }],
          details: { success: true, tables: tableNames },
        };
      },
    };

    const getSampleValuesTool: AgentTool = {
      name: 'get_sample_values',
      label: 'Get Sample Values',
      description: 'Get distinct sample values from a specific column to help with value grounding and schema linking.',
      parameters: Type.Object({
        intent: Type.String({ description: 'Explain why you need these sample values and how they help answer the business goal.' }),
        table: Type.String(),
        column: Type.String()
      }),
      execute: async (toolCallId, params: any) => {
        log(`Getting sample values for ${params.table}.${params.column}`);
        try {
          const tableName = quoteTableName(params.table);
          const columnName = quoteIdentifier(params.column);
          const columnKey = normalizeIdentifier(params.column);
          const res = await db.query(`SELECT DISTINCT ${columnName} FROM ${tableName} WHERE ${columnName} IS NOT NULL LIMIT 5`);
          const values = res.map(r => r[columnKey]);
          return {
            content: [{ type: 'text', text: JSON.stringify(values) }],
            details: { success: true }
          };
        } catch (e: any) {
          return {
            content: [{ type: 'text', text: `Error: ${e.message}` }],
            details: { success: false }
          };
        }
      }
    };

    const profileDataTool: AgentTool = {
      name: 'profile_data',
      label: 'Profile Data',
      description: 'Call this tool BEFORE writing your final query. It automatically profiles a table to help you understand its business semantics (row count, min/max values, distinct counts, and sample rows).',
      parameters: Type.Object({
        intent: Type.String({ description: 'Explain why you chose this table and what business meaning you expect to infer from profiling.' }),
        table: Type.String({ description: 'The table to profile. Remember to quote case-sensitive names.' })
      }),
      execute: async (toolCallId, params: any) => {
        log(`Profiling table: ${params.table}`);
        try {
          const tableName = quoteTableName(params.table);
          const tableKey = normalizeIdentifier(params.table.split('.').pop());
          const countRes = await db.query(`SELECT COUNT(*) as total FROM ${tableName}`);
          const sampleRes = await db.query(`SELECT * FROM ${tableName} LIMIT 5`);
          
          let profileResult = `Table: ${params.table}\nTotal Rows: ${countRes[0].total}\n\nSample Data (5 rows):\n${JSON.stringify(sampleRes, null, 2)}\n\n`;
          
          // Try to get min/max for numeric/date columns
          const schemaRes = await db.query(`
            SELECT column_name, data_type 
            FROM information_schema.columns 
            WHERE table_name = $1
          `, [tableKey]);
          
          for (const col of schemaRes) {
            if (col.data_type.includes('integer') || col.data_type.includes('numeric') || col.data_type.includes('date') || col.data_type.includes('timestamp')) {
              try {
                const columnName = quoteIdentifier(col.column_name);
                const stats = await db.query(`SELECT MIN(${columnName}) as min_val, MAX(${columnName}) as max_val FROM ${tableName}`);
                profileResult += `Column "${col.column_name}" (${col.data_type}): MIN=${stats[0].min_val}, MAX=${stats[0].max_val}\n`;
              } catch (e) {
                // Ignore errors for specific columns
              }
            }
          }
          
          return {
            content: [{ type: 'text', text: profileResult }],
            details: { success: true }
          };
        } catch (e: any) {
          log(`Profiling failed: ${e.message}`);
          return {
            content: [{ type: 'text', text: `Error profiling table: ${e.message}` }],
            details: { success: false, error: e.message }
          };
        }
      }
    };

    const executeSqlTool: AgentTool = {
      name: 'execute_sql',
      label: 'Execute SQL',
      description: 'Execute a SQL query against the database to verify its syntax and logic, and retrieve results.',
      parameters: Type.Object({
        intent: Type.String({ description: 'Why run this SQL now. Map the business goal to tables, filters, aggregations, and sorting.' }),
        business_logic: Type.String({ description: 'Step-by-step business meaning of the SQL in plain language (not just SQL syntax).' }),
        expected_outcome: Type.String({ description: 'What result would convince you this SQL truly answers the business goal.' }),
        sql: Type.String({ description: 'The PostgreSQL query to execute. Remember to quote case-sensitive identifiers (tables, columns) in PostgreSQL.' })
      }),
      execute: async (_toolCallId, params: any) => {
        sqlStep += 1;
        const step = sqlStep;
        log(`[SQL#${step}] Executing SQL: ${params.sql}`);
        finalSql = params.sql;
        try {
          assertReadOnlySql(params.sql);
          const res = await db.query(params.sql);
          finalData = res;
          queryTrace.push({
            step,
            sql: params.sql,
            rowCount: res.length,
            intent: params.intent,
            business_logic: params.business_logic,
          });
          log(`[SQL#${step}] Execution successful. Retrieved ${res.length} rows.`);
          return {
            content: [{ type: 'text', text: `Success (SQL#${step}). Retrieved ${res.length} rows. Sample data:\n${JSON.stringify(res.slice(0, 10))}` }],
            details: { success: true, rows: res.length, step }
          };
        } catch (e: any) {
          log(`Execution failed: ${e.message}`);
          return {
            content: [{ type: 'text', text: `Error executing SQL: ${e.message}\nPlease revise your SQL and try again.` }],
            details: { success: false, error: e.message }
          };
        }
      }
    };

    const submitResultTool: AgentTool = {
      name: 'submit_final_result',
      label: 'Submit Result',
      description: 'Call this tool when you have successfully executed a SQL query that achieves the business goal, and you are ready to provide the final business conclusion.',
      parameters: Type.Object({
        analysis_plan: Type.String({ description: 'The business modeling plan you formed: entities, metrics, time grain, and which analyses you ran (trend, decline detection, anomaly checks).' }),
        business_understanding: Type.String({ description: 'Only table/column semantics supported by schema or profile_data. No guesses about team intent or project purpose.' }),
        confidence: Type.String({ description: 'high/medium/low with concrete evidence references only.' }),
        limitations: Type.String({ description: 'Only factual gaps proven by schema/profile/SQL result (missing fields, time range, grain). No hypothetical risks.' }),
        findings: Type.Array(Type.Object({
          id: Type.String(),
          title: Type.String(),
          summary: Type.String({ description: 'One-sentence evidence-backed finding.' }),
          evidence_sql_step: Type.Number({ description: 'The SQL# step number that proves this finding.' }),
          evidence_metrics: Type.Optional(Type.Object({}, { additionalProperties: true })),
          severity: Type.Optional(Type.String()),
        }), { minItems: 1 }),
        conclusion: Type.String({
          description: 'Optional short summary. Prefer structured findings. Do not repeat findings tables. Use empty string if findings are sufficient.',
        }),
        primary_chart_sql_step: Type.Optional(Type.Number({ description: 'Which SQL# step should power the primary chart.' })),
        chartConfig: Type.Optional(Type.Object({
          type: Type.String({ description: 'The type of chart to render. Usually "bar" or "metric_cards".' }),
          labelColumn: Type.String({ description: 'The column name from the SQL result to use as labels/categories.' }),
          valueColumn: Type.String({ description: 'The column name from the SQL result to use as numeric values.' }),
          title: Type.String({ description: 'A short title for the chart.' }),
          limit: Type.Optional(Type.Number({ description: 'How many rows to show in the chart. Should match SQL LIMIT when using Top N queries.' }))
        }, { description: 'Optional configuration to tell the frontend how to visualize the data.' }))
      }),
      execute: async (_toolCallId, params: any) => {
        log(`[分析计划] ${params.analysis_plan}`);
        for (const finding of params.findings as AnalysisFinding[]) {
          log(`[结论] ${finding.id} ${finding.title} ← 证据 SQL#${finding.evidence_sql_step}`);
        }
        log(`Submitting final conclusion...`);

        const chartStep = params.primary_chart_sql_step as number | undefined;
        if (chartStep) {
          const trace = queryTrace.find(item => item.step === chartStep);
          if (trace) {
            finalSql = trace.sql;
            try {
              finalData = await db.query(trace.sql);
            } catch {
              // keep last successful finalData
            }
          }
        }

        finalConclusion = JSON.stringify({
          text: params.conclusion || '',
          chartConfig: params.chartConfig,
          analysis_plan: params.analysis_plan,
          findings: params.findings,
          queryTrace,
          primary_chart_sql_step: chartStep,
          reasoning: {
            business_understanding: params.business_understanding,
            confidence: params.confidence,
            limitations: params.limitations,
          },
        });
        isDone = true;
        return {
          content: [{ type: 'text', text: 'Result submitted successfully.' }],
          details: { success: true },
          terminate: true // Tell the agent to stop
        };
      }
    };

    const agent = new Agent({
      streamFn: (modelArg, context, options) => {
        return provider.streamSimple(modelArg as any, context, {
          ...options,
          apiKey: process.env.OPENAI_API_KEY
        });
      },
      initialState: {
        model,
        systemPrompt: `You are an expert business data analyst following the DeepEye-SQL methodology.
Your objective is to achieve this business goal: ${businessGoal}

Here is the database schema:
${rawSchema}

Business modeling workflow (mandatory):
1. Discover: call \`list_tables\`, then \`profile_data\` for EVERY relevant table (not just one). Understand grain (daily/project/developer), metrics, and time range.
2. Plan: form an analysis plan BEFORE final SQL. The plan must decide:
   - business entities (project, developer, time)
   - core metrics (linesAdded, commitCount, etc.)
   - analyses to run, e.g. monthly trend, MoM change, projects with large declines, field anomalies
   - Do NOT stop at null/range/uniqueness checks unless the goal is purely technical data-quality.
3. Execute: run MULTIPLE \`execute_sql\` steps. Each SQL is numbered SQL#1, SQL#2... Minimum expectations:
   - at least one time-series or period comparison analysis when date exists
   - at least one entity-level comparison (e.g. project ranking or decline) when project fields exist
   - include field anomaly checks only as part of a broader business picture
4. Submit: use \`submit_final_result\` with \`analysis_plan\` and structured \`findings\`. Every finding MUST reference \`evidence_sql_step\`.

Findings rules:
- Each finding = one proven fact with metrics from that SQL step.
- No speculation (可能/也许/建议/推测). No project-purpose guesses.
- findings[] is the primary user-facing output; \`conclusion\` text is optional and brief.

Important:
- Always quote case-sensitive identifiers (tables, columns) in PostgreSQL.
- Do not guess data; rely on executed SQL results.
- You MUST use \`submit_final_result\` to finish the task.
- Set \`primary_chart_sql_step\` + \`chartConfig\` to the SQL step that best visualizes the main business answer.`,
        messages: [],
        tools: [getSchemaTool, listTablesTool, getSampleValuesTool, profileDataTool, executeSqlTool, submitResultTool]
      },
      beforeToolCall: async (context) => {
        const args = (context.args ?? {}) as Record<string, unknown>;
        if (!['get_schema', 'list_tables'].includes(context.toolCall.name)) {
          logToolReasoning(context.toolCall.name, args);
        }
        if (context.toolCall.name === 'list_tables' && typeof args.intent === 'string') {
          log(`[推理] list_tables: ${args.intent.trim()}`);
        }
        return undefined;
      },
    });

    agent.subscribe(async (event) => {
      if (event.type === 'message_update' && event.assistantMessageEvent.type === 'text_delta') {
        // Skip streaming token noise in user-visible logs.
        return;
      }
    });

    log('Starting DeepEye-SQL Agent Workflow...');
    await agent.prompt(`Please start the process to achieve the goal: ${businessGoal}`);

    if (!isDone) {
      log('Agent finished without submitting a final result. Using last known state.');
    }

    return {
      sql: finalSql,
      data: finalData,
      conclusion: finalConclusion || 'The agent did not provide a final conclusion.',
      logs,
      queryTrace,
    };

  } finally {
    log('Closing database connection.');
    await db.close();
  }
}
