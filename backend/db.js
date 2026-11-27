import pg from 'pg';
import fs from 'node:fs/promises';
const {Pool}=pg;
export const pool=new Pool({connectionString:process.env.DATABASE_URL || 'postgres://rfq:rfqpassword@localhost:5432/rfq_auction'});
// Also supports deployments where the DBA creates the tables in advance.
export async function initDb(){const sql=await fs.readFile(new URL('../db/schema.sql',import.meta.url),'utf8');await pool.query(sql);}
export async function transaction(fn){const client=await pool.connect();try{await client.query('BEGIN');const result=await fn(client);await client.query('COMMIT');return result;}catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}}
