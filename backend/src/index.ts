import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import { runSqlAgent } from './agent/sqlAgent.js';
import { initSystemDb, systemDb } from './db/systemDb.js';
import { formatTaskDetail, formatTaskSummary, isUuid, taskLookupClause } from './db/taskId.js';
import { loadAndScheduleJobs, scheduleJob, stopJob } from './scheduler/index.js';
import { createDBConnection } from './db/index.js';

dotenv.config();

const app = express();
app.use(cors());
app.use(express.json());

// Initialize System DB and Scheduler
initSystemDb().then(() => {
  loadAndScheduleJobs();
});

app.post('/api/run-agent', async (req, res) => {
  const { connectorId, businessGoal } = req.body;

  if (!connectorId || !businessGoal) {
    return res.status(400).json({ error: 'connectorId and businessGoal are required' });
  }

  // Set up SSE
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');

  const onProgress = (msg: string) => {
    res.write(`data: ${JSON.stringify({ type: 'log', message: msg })}\n\n`);
  };

  try {
    // Fetch dbUrl from connector
    const connRes = await systemDb.query('SELECT db_url FROM connectors WHERE id = $1', [connectorId]);
    if (connRes.rows.length === 0) {
      res.write(`data: ${JSON.stringify({ type: 'error', error: 'Connector not found' })}\n\n`);
      return res.end();
    }
    const dbUrl = connRes.rows[0].db_url;

    // Save task history to system DB
    const taskRes = await systemDb.query(
      'INSERT INTO tasks (business_goal, db_url, connector_id, status) VALUES ($1, $2, $3, $4) RETURNING public_id',
      [businessGoal, dbUrl, connectorId, 'running']
    );
    const taskId = taskRes.rows[0].public_id;

    const result = await runSqlAgent(dbUrl, businessGoal, onProgress);

    await systemDb.query(
      `UPDATE tasks
       SET sql_query = $1, result_data = $2, conclusion = $3, agent_logs = $4, status = $5
       WHERE public_id = $6`,
      [result.sql, JSON.stringify(result.data), result.conclusion, JSON.stringify(result.logs), 'completed', taskId]
    );

    res.write(`data: ${JSON.stringify({ type: 'done', result: { ...result, taskId } })}\n\n`);
    res.end();
  } catch (error: any) {
    console.error('Agent Error Details:', error);
    res.write(`data: ${JSON.stringify({ type: 'error', error: error.message || 'Internal server error' })}\n\n`);
    res.end();
  }
});

// API: Connectors
app.get('/api/connectors', async (req, res) => {
  try {
    const result = await systemDb.query('SELECT * FROM connectors ORDER BY created_at DESC');
    res.json(result.rows);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

app.post('/api/connectors', async (req, res) => {
  const { name, dbUrl } = req.body;
  try {
    const result = await systemDb.query(
      'INSERT INTO connectors (name, db_url) VALUES ($1, $2) RETURNING *',
      [name, dbUrl]
    );
    res.json(result.rows[0]);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

app.put('/api/connectors/:id', async (req, res) => {
  const { name, dbUrl } = req.body;
  try {
    const result = await systemDb.query(
      'UPDATE connectors SET name = $1, db_url = $2 WHERE id = $3 RETURNING *',
      [name, dbUrl, req.params.id]
    );
    res.json(result.rows[0]);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

app.delete('/api/connectors/:id', async (req, res) => {
  try {
    await systemDb.query('DELETE FROM connectors WHERE id = $1', [req.params.id]);
    res.json({ success: true });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

app.post('/api/connectors/test', async (req, res) => {
  const { dbUrl } = req.body;
  if (!dbUrl) {
    return res.status(400).json({ error: 'dbUrl is required' });
  }
  try {
    const db = await createDBConnection(dbUrl);
    // Fetch schema to ensure connection and permissions are valid
    await db.getSchema();
    await db.close();
    res.json({ success: true });
  } catch (error: any) {
    console.error('Test Connection Error:', error);
    res.status(400).json({ error: error.message || 'Connection failed' });
  }
});

// API: Get Task History
app.get('/api/tasks', async (req, res) => {
  try {
    const result = await systemDb.query(`
      SELECT t.public_id, t.business_goal, t.db_url, t.connector_id, t.created_at, t.status, c.name as connector_name
      FROM tasks t 
      LEFT JOIN connectors c ON t.connector_id = c.id 
      ORDER BY t.created_at DESC LIMIT 50
    `);
    res.json(result.rows.map(formatTaskSummary));
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

app.get('/api/tasks/:id', async (req, res) => {
  try {
    const lookup = taskLookupClause(req.params.id);
    if (!lookup) {
      return res.status(400).json({ error: 'Invalid task id' });
    }

    const result = await systemDb.query(`
      SELECT t.public_id, t.business_goal, t.db_url, t.connector_id, t.created_at, t.status,
             t.sql_query, t.result_data, t.conclusion, t.agent_logs, c.name as connector_name
      FROM tasks t
      LEFT JOIN connectors c ON t.connector_id = c.id
      WHERE ${lookup.sql}
    `, [lookup.value]);

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Task not found' });
    }

    res.json(formatTaskDetail(result.rows[0]));
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

// API: Save SQL
app.post('/api/saved-sqls', async (req, res) => {
  const { taskId, name, sqlQuery } = req.body;
  try {
    if (!taskId || !isUuid(String(taskId))) {
      return res.status(400).json({ error: 'Valid taskId (UUID) is required' });
    }

    const taskRes = await systemDb.query('SELECT id FROM tasks WHERE public_id = $1', [taskId]);
    if (taskRes.rows.length === 0) {
      return res.status(404).json({ error: 'Task not found' });
    }

    const result = await systemDb.query(
      'INSERT INTO saved_sqls (task_id, name, sql_query) VALUES ($1, $2, $3) RETURNING *',
      [taskRes.rows[0].id, name, sqlQuery]
    );
    res.json(result.rows[0]);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

// API: Get Saved SQLs
app.get('/api/saved-sqls', async (req, res) => {
  try {
    const result = await systemDb.query('SELECT * FROM saved_sqls ORDER BY created_at DESC');
    res.json(result.rows);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

// API: Create Scheduled Job
app.post('/api/scheduled-jobs', async (req, res) => {
  const { savedSqlId, cronExpression, feishuWebhook } = req.body;
  try {
    const result = await systemDb.query(
      'INSERT INTO scheduled_jobs (saved_sql_id, cron_expression, feishu_webhook) VALUES ($1, $2, $3) RETURNING *',
      [savedSqlId, cronExpression, feishuWebhook]
    );
    
    const job = result.rows[0];
    
    // Fetch full job details for scheduler
    const fullJobRes = await systemDb.query(`
      SELECT j.id, j.cron_expression, j.feishu_webhook, s.sql_query, t.db_url, s.name
      FROM scheduled_jobs j
      JOIN saved_sqls s ON j.saved_sql_id = s.id
      JOIN tasks t ON s.task_id = t.id
      WHERE j.id = $1
    `, [job.id]);
    
    scheduleJob(fullJobRes.rows[0]);
    
    res.json(job);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

// API: Get Scheduled Jobs
app.get('/api/scheduled-jobs', async (req, res) => {
  try {
    const result = await systemDb.query(`
      SELECT j.*, s.name as sql_name 
      FROM scheduled_jobs j 
      JOIN saved_sqls s ON j.saved_sql_id = s.id 
      ORDER BY j.created_at DESC
    `);
    res.json(result.rows);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

const PORT = process.env.PORT || 3001;
app.listen(PORT, () => {
  console.log(`Backend server running on http://localhost:${PORT}`);
});
