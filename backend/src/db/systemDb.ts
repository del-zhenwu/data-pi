import { Pool } from 'pg';
import dotenv from 'dotenv';

dotenv.config();

const SYSTEM_DB_URL = process.env.SYSTEM_DB_URL || 'postgres://pi_user:pi_password@localhost:25432/pi_system';

export const systemDb = new Pool({
  connectionString: SYSTEM_DB_URL,
});

export async function initSystemDb() {
  const client = await systemDb.connect();
  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS connectors (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL,
        db_url TEXT NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS tasks (
        id SERIAL PRIMARY KEY,
        public_id UUID NOT NULL DEFAULT gen_random_uuid(),
        business_goal TEXT NOT NULL,
        db_url TEXT NOT NULL,
        connector_id INTEGER REFERENCES connectors(id),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );

      -- Add connector_id to existing tasks table if it was created before
      DO $$ 
      BEGIN 
        BEGIN
          ALTER TABLE tasks ADD COLUMN connector_id INTEGER REFERENCES connectors(id);
        EXCEPTION
          WHEN duplicate_column THEN NULL;
        END;
        BEGIN
          ALTER TABLE tasks ADD COLUMN sql_query TEXT;
        EXCEPTION
          WHEN duplicate_column THEN NULL;
        END;
        BEGIN
          ALTER TABLE tasks ADD COLUMN result_data JSONB;
        EXCEPTION
          WHEN duplicate_column THEN NULL;
        END;
        BEGIN
          ALTER TABLE tasks ADD COLUMN conclusion TEXT;
        EXCEPTION
          WHEN duplicate_column THEN NULL;
        END;
        BEGIN
          ALTER TABLE tasks ADD COLUMN agent_logs JSONB;
        EXCEPTION
          WHEN duplicate_column THEN NULL;
        END;
        BEGIN
          ALTER TABLE tasks ADD COLUMN status TEXT DEFAULT 'completed';
        EXCEPTION
          WHEN duplicate_column THEN NULL;
        END;
        BEGIN
          ALTER TABLE tasks ADD COLUMN public_id UUID;
        EXCEPTION
          WHEN duplicate_column THEN NULL;
        END;
      END $$;

      UPDATE tasks SET public_id = gen_random_uuid() WHERE public_id IS NULL;

      DO $$
      BEGIN
        BEGIN
          ALTER TABLE tasks ALTER COLUMN public_id SET DEFAULT gen_random_uuid();
        EXCEPTION
          WHEN others THEN NULL;
        END;
        BEGIN
          ALTER TABLE tasks ALTER COLUMN public_id SET NOT NULL;
        EXCEPTION
          WHEN others THEN NULL;
        END;
      END $$;

      CREATE UNIQUE INDEX IF NOT EXISTS tasks_public_id_key ON tasks(public_id);

      -- Insert default connector if none exists
      INSERT INTO connectors (name, db_url)
      SELECT 'Devs Eagle DB', 'postgres://admin:admin@localhost:16432/devs_eagle'
      WHERE NOT EXISTS (SELECT 1 FROM connectors WHERE name = 'Devs Eagle DB');

      CREATE TABLE IF NOT EXISTS saved_sqls (
        id SERIAL PRIMARY KEY,
        task_id INTEGER REFERENCES tasks(id),
        name TEXT NOT NULL,
        sql_query TEXT NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS scheduled_jobs (
        id SERIAL PRIMARY KEY,
        saved_sql_id INTEGER REFERENCES saved_sqls(id),
        cron_expression TEXT NOT NULL,
        feishu_webhook TEXT,
        status TEXT DEFAULT 'active',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);
    console.log('System database initialized successfully.');
  } catch (error) {
    console.error('Error initializing system database:', error);
  } finally {
    client.release();
  }
}
