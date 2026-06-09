import { Pool } from 'pg';
import mysql from 'mysql2/promise';
import sqlite3 from 'sqlite3';

export interface DBConnection {
  query(sql: string, params?: any[]): Promise<any[]>;
  getSchema(): Promise<string>;
  close(): Promise<void>;
}

export async function createDBConnection(url: string): Promise<DBConnection> {
  if (url.startsWith('postgres://') || url.startsWith('postgresql://')) {
    const pool = new Pool({ connectionString: url });
    return {
      query: async (sql: string, params?: any[]) => {
        const res = await pool.query(sql, params);
        return res.rows;
      },
      getSchema: async () => {
        const res = await pool.query(`
          SELECT table_name, column_name, data_type 
          FROM information_schema.columns 
          WHERE table_schema = 'public'
          ORDER BY table_name, ordinal_position;
        `);
        
        const schemaMap: Record<string, string[]> = {};
        for (const row of res.rows) {
          // Add quotes around table names to handle mixed case like "DailyMetric"
          const tableName = `"${row.table_name}"`;
          if (!schemaMap[tableName]) schemaMap[tableName] = [];
          schemaMap[tableName].push(`${row.column_name} (${row.data_type})`);
        }
        
        return Object.entries(schemaMap)
          .map(([table, cols]) => `Table: ${table}\nColumns: ${cols.join(', ')}`)
          .join('\n\n');
      },
      close: async () => {
        await pool.end();
      }
    };
  } else if (url.startsWith('mysql://')) {
    const connection = await mysql.createConnection(url);
    return {
      query: async (sql: string, params?: any[]) => {
        const [rows] = await connection.query(sql, params);
        return rows as any[];
      },
      getSchema: async () => {
        const [rows] = await connection.query(`
          SELECT TABLE_NAME, COLUMN_NAME, DATA_TYPE 
          FROM information_schema.COLUMNS 
          WHERE TABLE_SCHEMA = DATABASE()
          ORDER BY TABLE_NAME, ORDINAL_POSITION;
        `);
        
        const schemaMap: Record<string, string[]> = {};
        for (const row of rows as any[]) {
          if (!schemaMap[row.TABLE_NAME]) schemaMap[row.TABLE_NAME] = [];
          schemaMap[row.TABLE_NAME].push(`${row.COLUMN_NAME} (${row.DATA_TYPE})`);
        }
        
        return Object.entries(schemaMap)
          .map(([table, cols]) => `Table: ${table}\nColumns: ${cols.join(', ')}`)
          .join('\n\n');
      },
      close: async () => {
        await connection.end();
      }
    };
  } else if (url.startsWith('sqlite://')) {
    const dbPath = url.replace('sqlite://', '');
    const db = new sqlite3.Database(dbPath);
    return {
      query: (sql: string, params: any[] = []) => {
        return new Promise((resolve, reject) => {
          db.all(sql, params, (err, rows) => {
            if (err) reject(err);
            else resolve(rows);
          });
        });
      },
      getSchema: () => {
        return new Promise((resolve, reject) => {
          db.all(`SELECT name FROM sqlite_master WHERE type='table';`, async (err, tables: any[]) => {
            if (err) return reject(err);
            const schemaMap: Record<string, string[]> = {};
            for (const table of tables) {
              const tableName = table.name;
              await new Promise<void>((res, rej) => {
                db.all(`PRAGMA table_info(${tableName});`, (e, cols: any[]) => {
                  if (e) return rej(e);
                  schemaMap[tableName] = cols.map(c => `${c.name} (${c.type})`);
                  res();
                });
              });
            }
            resolve(Object.entries(schemaMap)
              .map(([table, cols]) => `Table: ${table}\nColumns: ${cols.join(', ')}`)
              .join('\n\n'));
          });
        });
      },
      close: () => {
        return new Promise((resolve, reject) => {
          db.close((err) => {
            if (err) reject(err);
            else resolve();
          });
        });
      }
    };
  } else {
    throw new Error('Unsupported database URL format. Only postgres://, mysql://, and sqlite:// are supported.');
  }
}
