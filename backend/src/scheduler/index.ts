import cron from 'node-cron';
import axios from 'axios';
import { systemDb } from '../db/systemDb.js';
import { createDBConnection } from '../db/index.js';

// Store active cron jobs in memory to manage them
const activeJobs: Record<number, cron.ScheduledTask> = {};

export async function loadAndScheduleJobs() {
  try {
    const res = await systemDb.query(`
      SELECT j.id, j.cron_expression, j.feishu_webhook, s.sql_query, t.db_url, s.name
      FROM scheduled_jobs j
      JOIN saved_sqls s ON j.saved_sql_id = s.id
      JOIN tasks t ON s.task_id = t.id
      WHERE j.status = 'active'
    `);

    const jobs = res.rows;
    console.log(`Loading ${jobs.length} scheduled jobs from database...`);

    for (const job of jobs) {
      scheduleJob(job);
    }
  } catch (error) {
    console.error('Failed to load scheduled jobs:', error);
  }
}

export function scheduleJob(job: any) {
  // Clear existing job if it exists
  if (activeJobs[job.id]) {
    activeJobs[job.id].stop();
  }

  const task = cron.schedule(job.cron_expression, async () => {
    console.log(`[Cron] Executing job ${job.id} for SQL: ${job.name}`);
    try {
      // 1. Execute SQL
      const db = await createDBConnection(job.db_url);
      const data = await db.query(job.sql_query);
      await db.close();

      // 2. Format Data for Feishu
      const dataPreview = data.slice(0, 10); // Send top 10 rows
      const textContent = `📊 **Data Pi Agent Alert**\n\n**Task**: ${job.name}\n**Time**: ${new Date().toLocaleString()}\n\n**Result Preview (${data.length} total rows)**:\n\`\`\`json\n${JSON.stringify(dataPreview, null, 2)}\n\`\`\``;

      // 3. Send to Feishu Webhook
      if (job.feishu_webhook) {
        await axios.post(job.feishu_webhook, {
          msg_type: 'text',
          content: {
            text: textContent
          }
        });
        console.log(`[Cron] Successfully sent alert to Feishu for job ${job.id}`);
      }
    } catch (error: any) {
      console.error(`[Cron] Error executing job ${job.id}:`, error.message);
      if (job.feishu_webhook) {
        await axios.post(job.feishu_webhook, {
          msg_type: 'text',
          content: {
            text: `❌ **Data Pi Agent Error**\n\nFailed to execute scheduled task: ${job.name}\nError: ${error.message}`
          }
        }).catch(e => console.error('Failed to send error alert to Feishu', e.message));
      }
    }
  });

  activeJobs[job.id] = task;
  console.log(`Scheduled job ${job.id} with cron: ${job.cron_expression}`);
}

export function stopJob(jobId: number) {
  if (activeJobs[jobId]) {
    activeJobs[jobId].stop();
    delete activeJobs[jobId];
    console.log(`Stopped job ${jobId}`);
  }
}
