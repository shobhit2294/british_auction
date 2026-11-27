import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {HttpError,status,validateBid,validateRfq} from './validation.js';
import {pool,transaction} from './db.js';

// Ranking is per supplier's lowest quote, with deterministic tie breaking.
const BEST=`SELECT DISTINCT ON (supplier_key) * FROM bids WHERE rfq_id=$1 ORDER BY supplier_key,total_cents ASC,created_at ASC,id ASC`;
async function best(client,id){const {rows}=await client.query(BEST,[id]);return rows.sort((a,b)=>Number(a.total_cents)-Number(b.total_cents)||new Date(a.created_at)-new Date(b.created_at)||a.id.localeCompare(b.id));}
const pythonFile=fileURLToPath(new URL('../python/engine.py',import.meta.url));
export function decide(input){const p=spawnSync(process.env.PYTHON_BIN||'python3',[pythonFile],{input:JSON.stringify(input),encoding:'utf8',timeout:5000});if(p.status!==0)throw new Error(`Python engine failed: ${p.stderr||p.stdout}`);return JSON.parse(p.stdout);}
function enrich(r,ranking,now){return {...r,status:status(r,now),lowest_cents:ranking[0]?.total_cents??null,supplier_count:ranking.length};}
export async function createRfq(body){const v=validateRfq(body);return transaction(async c=>{const q=await c.query(`INSERT INTO rfqs(reference,name,starts_at,initial_close_at,current_close_at,forced_close_at,pickup_at,trigger_window_minutes,extension_minutes,trigger_type) VALUES($1,$2,$3,$4,$4,$5,$6,$7,$8,$9) RETURNING *`,[v.reference,v.name,v.start,v.close,v.force,v.pickup,v.x,v.y,v.trigger]);const r=q.rows[0];await c.query(`INSERT INTO events(rfq_id,kind,message) VALUES($1,'CREATED',$2)`,[r.id,`Auction ${r.reference} created`]);return enrich(r,[],new Date());});}
export async function listRfqs(){const {rows}=await pool.query(`SELECT r.*, (SELECT MIN(b.total_cents) FROM bids b WHERE b.rfq_id=r.id) AS lowest_cents, (SELECT COUNT(DISTINCT b.supplier_key)::integer FROM bids b WHERE b.rfq_id=r.id) AS supplier_count, (SELECT COUNT(*)::integer FROM bids b WHERE b.rfq_id=r.id) AS bid_count FROM rfqs r ORDER BY r.created_at DESC`);return rows.map(r=>({...r,status:status(r)}));}
export async function detail(id){const r=(await pool.query('SELECT * FROM rfqs WHERE id=$1',[id])).rows[0];if(!r)throw new HttpError('RFQ not found',404);const [ranking,bids,events]=await Promise.all([best(pool,id),pool.query('SELECT * FROM bids WHERE rfq_id=$1 ORDER BY created_at DESC,id DESC',[id]),pool.query('SELECT * FROM events WHERE rfq_id=$1 ORDER BY created_at DESC,id DESC',[id])]);return {...enrich(r,ranking,new Date()),rankings:ranking.map((b,i)=>({...b,rank:i+1})),bid_count:bids.rows.length,bids:bids.rows,events:events.rows};}
export async function placeBid(id,body){return transaction(async client=>{
  // PostgreSQL row lock serializes simultaneous bids for the same RFQ.
  const row=(await client.query('SELECT * FROM rfqs WHERE id=$1 FOR UPDATE',[id])).rows[0];
  if(!row)throw new HttpError('RFQ not found',404);
  // Take the authoritative database clock AFTER waiting for the row lock.
  const now=(await client.query('SELECT clock_timestamp() AS now')).rows[0].now;
  if(status(row,now)!=='ACTIVE')throw new HttpError('Auction is not accepting bids');
  const b=validateBid(body,now);
  const before=await best(client,id);
  const prev=before.find(x=>x.supplier_key===b.key);
  if(prev&&b.total>=Number(prev.total_cents))throw new HttpError('New bid must be lower than your previous bid');
  const inserted=(await client.query(`INSERT INTO bids(rfq_id,supplier_name,supplier_key,freight_cents,origin_cents,destination_cents,total_cents,transit_days,valid_until,created_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,[id,b.supplier,b.key,b.freight,b.origin,b.destination,b.total,b.transit,b.validity,now])).rows[0];
  const after=await best(client,id);
  const decision=decide({before,after,now:now.toISOString(),current_close_at:row.current_close_at.toISOString(),forced_close_at:row.forced_close_at.toISOString(),trigger_window_minutes:row.trigger_window_minutes,extension_minutes:row.extension_minutes,trigger_type:row.trigger_type});
  await client.query(`INSERT INTO events(rfq_id,bid_id,kind,message,details_json,created_at) VALUES($1,$2,'BID',$3,$4,$5)`,[id,inserted.id,`${b.supplier} submitted a bid of ${(b.total/100).toFixed(2)}`,JSON.stringify({total_cents:b.total,rank_changed:decision.rank_changed,l1_changed:decision.l1_changed}),now]);
  if(decision.extended){await client.query('UPDATE rfqs SET current_close_at=$1 WHERE id=$2',[decision.new_close_at,id]);await client.query(`INSERT INTO events(rfq_id,bid_id,kind,message,details_json,created_at) VALUES($1,$2,'EXTENSION',$3,$4,$5)`,[id,inserted.id,decision.reason,JSON.stringify({previous_close_at:row.current_close_at.toISOString(),new_close_at:decision.new_close_at,trigger_type:row.trigger_type}),now]);}
  return {bid_id:inserted.id,decision};
});}
