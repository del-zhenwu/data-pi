import axios from 'axios';

// Create an Axios instance with a base URL.
// In development, Vite will proxy '/api' to 'http://localhost:3001'.
// In production, this allows the frontend to be served from the same origin.
export const api = axios.create({
  baseURL: '/api',
  timeout: 180000,
});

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

export interface AgentResult {
  taskId: string;
  sql: string;
  data: any[];
  conclusion: string;
  logs: string[];
  queryTrace?: QueryTraceStep[];
}

export interface Task {
  id: string;
  business_goal: string;
  db_url: string;
  connector_id: number | null;
  connector_name: string | null;
  created_at: string;
  status?: string;
  result?: AgentResult | null;
}

export interface Connector {
  id: number;
  name: string;
  db_url: string;
}

export interface ScheduledJob {
  id: number;
  sql_name: string;
  cron_expression: string;
  feishu_webhook: string;
  status: string;
}

export const ApiService = {
  // Connectors
  getConnectors: () => api.get<Connector[]>('/connectors').then(res => res.data),
  addConnector: (name: string, dbUrl: string) => api.post<Connector>('/connectors', { name, dbUrl }).then(res => res.data),
  updateConnector: (id: number, name: string, dbUrl: string) => api.put<Connector>(`/connectors/${id}`, { name, dbUrl }).then(res => res.data),
  deleteConnector: (id: number) => api.delete(`/connectors/${id}`).then(res => res.data),
  testConnector: (dbUrl: string) => api.post('/connectors/test', { dbUrl }).then(res => res.data),

  // Tasks & Agent
  getTasks: () => api.get<Task[]>('/tasks').then(res => res.data),
  getTask: (id: string) => api.get<Task>(`/tasks/${id}`).then(res => res.data),
  runAgentStream: async (connectorId: number, businessGoal: string, onEvent: (event: any) => void) => {
    let response: Response;
    try {
      response = await fetch('/api/run-agent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ connectorId, businessGoal })
      });
    } catch {
      throw new Error('无法连接后端服务，请确认 backend 已在 localhost:3001 运行');
    }

    if (!response.ok) {
      throw new Error(`HTTP error! status: ${response.status}`);
    }

    const reader = response.body?.getReader();
    const decoder = new TextDecoder('utf-8');

    if (!reader) throw new Error('No reader available');

    let buffer = '';
    let terminalEvent = false;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n\n');
      buffer = lines.pop() || '';

      for (const line of lines) {
        if (line.startsWith('data: ')) {
          try {
            const data = JSON.parse(line.substring(6));
            onEvent(data);
            if (data.type === 'done' || data.type === 'error') {
              terminalEvent = true;
            }
          } catch (e) {
            console.error('Error parsing SSE data:', e);
          }
        }
      }
    }

    if (!terminalEvent) {
      throw new Error('Agent 连接意外中断，未收到完成或错误事件。请检查后端日志后重试。');
    }
  },

  // SQL & Jobs
  saveSql: (taskId: string, name: string, sqlQuery: string) => api.post('/saved-sqls', { taskId, name, sqlQuery }).then(res => res.data),
  getJobs: () => api.get<ScheduledJob[]>('/scheduled-jobs').then(res => res.data),
  scheduleJob: (savedSqlId: number, cronExpression: string, feishuWebhook: string) => api.post('/scheduled-jobs', { savedSqlId, cronExpression, feishuWebhook }).then(res => res.data),
};
