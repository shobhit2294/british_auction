export class HttpError extends Error { constructor(message, code=400) { super(message); this.status=code; } }
export function time(value, label) {
  if(typeof value!=='string' || !/(?:Z|[+-]\d\d:\d\d)$/.test(value) || !Number.isFinite(Date.parse(value))) throw new HttpError(`${label} must be an ISO timestamp with timezone`);
  return new Date(value);
}
export function money(v, name) {
  if(!/^(?:\d+)(?:\.\d{1,2})?$/.test(String(v))) throw new HttpError(`${name} must be a non-negative amount with at most 2 decimals`);
  const [whole, decimals=''] = String(v).split('.');
  const cents=BigInt(whole)*100n + BigInt(decimals.padEnd(2,'0'));
  if(cents>10_000_000_000_000n) throw new HttpError(`${name} is too large`);
  return Number(cents);
}
export function whole(v, name, min, max) {
  if(typeof v==='boolean'||!/^\d+$/.test(String(v)) || !Number.isSafeInteger(Number(v)) || Number(v)<min || Number(v)>max) throw new HttpError(`${name} must be a whole number from ${min} to ${max}`);
  return Number(v);
}
export function text(v,name,min,max) {
  const s=typeof v==='string'?v.trim():'';
  if(s.length<min||s.length>max) throw new HttpError(`${name} must be ${min}-${max} characters`);
  return s;
}
export function validateRfq(b) {
  const name=text(b.name,'RFQ name',3,120), reference=text(b.reference,'Reference',2,40).toUpperCase();
  const start=time(b.starts_at,'Start'), close=time(b.closes_at,'Close'), force=time(b.forced_close_at,'Forced close'), pickup=time(b.pickup_at,'Pickup');
  if(!(start<close&&close<force)) throw new HttpError('Start < close < forced close is required');
  if(pickup<=start) throw new HttpError('Pickup must be after auction start');
  const x=whole(b.trigger_window_minutes,'Trigger window',1,1440),y=whole(b.extension_minutes,'Extension duration',1,1440);
  if(!['ANY_BID','ANY_RANK_CHANGE','L1_CHANGE'].includes(b.trigger_type)) throw new HttpError('Invalid extension trigger');
  return {name,reference,start,close,force,pickup,x,y,trigger:b.trigger_type};
}
export function validateBid(b, now) {
  const supplier=text(b.supplier_name,'Supplier name',2,100), freight=money(b.freight_charges,'Freight'), origin=money(b.origin_charges,'Origin'), destination=money(b.destination_charges,'Destination');
  if(freight+origin+destination<=0)throw new HttpError('Total bid must be positive');
  const transit=whole(b.transit_days,'Transit days',1,365),validity=time(b.valid_until,'Validity');
  if(validity<=now)throw new HttpError('Quote validity must be in the future');
  return {supplier,key:supplier.toLocaleLowerCase('en-US'),freight,origin,destination,total:freight+origin+destination,transit,validity};
}
export function status(r,now=new Date()) {return now>=new Date(r.forced_close_at)?'FORCE_CLOSED':now>=new Date(r.current_close_at)?'CLOSED':now<new Date(r.starts_at)?'SCHEDULED':'ACTIVE';}
