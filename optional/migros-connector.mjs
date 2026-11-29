// Node.js 20+. Optional, local-only connector for authorized public catalogue access.
// No authentication, cookies, arbitrary URL forwarding or anti-bot bypass.
// Run on loopback; put behind your own authenticated HTTPS gateway if remote.
import http from 'node:http';
const origin=process.env.ALLOWED_ORIGIN||'https://alorak.github.io';
const port=Number(process.env.PORT||8787);
if(!Number.isInteger(port)||port<1||port>65535)throw Error('Invalid PORT');
if(new URL(origin).origin!==origin)throw Error('ALLOWED_ORIGIN must be an exact origin');
const endpoint='https://www.migros.com.tr/rest/search/screens/products';
let last=0,inFlight=false;
const server=http.createServer(async(req,res)=>{
  const allowed=req.headers.origin===origin;
  const headers={'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','Vary':'Origin','X-Content-Type-Options':'nosniff',...(allowed?{'Access-Control-Allow-Origin':origin}:{})};
  const send=(status,data,extra={})=>{res.writeHead(status,{...headers,...extra});res.end(JSON.stringify(data))};
  if(!allowed)return send(403,{error:'Origin not allowed'});
  let url;try{url=new URL(req.url,'http://localhost')}catch{return send(400,{error:'Invalid URL'})}
  if(url.pathname!=='/migros/search'||req.method!=='GET')return send(404,{error:'Not found'});
  const q=(url.searchParams.get('q')||'').trim();
  if(!q||q.length>180)return send(400,{error:'Invalid search term'});
  if(inFlight||Date.now()-last<700)return send(429,{error:'Rate limit'},{'Retry-After':'1'});
  inFlight=true;last=Date.now();
  try{
    const u=new URL(endpoint);u.searchParams.set('q',q);u.searchParams.set('page','1');u.searchParams.set('size','20');
    const upstream=await fetch(u,{headers:{Accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(10000)});
    if(!upstream.ok){await upstream.body?.cancel();return send(upstream.status===429?429:502,{error:'Upstream HTTP '+upstream.status})}
    if(!upstream.headers.get('content-type')?.includes('json')){await upstream.body?.cancel();return send(502,{error:'Unexpected upstream content type'})}
    const reader=upstream.body.getReader();let bytes=0;const chunks=[];
    for(;;){const {done,value}=await reader.read();if(done)break;bytes+=value.byteLength;if(bytes>2_000_000){await reader.cancel();return send(502,{error:'Upstream payload too large'})}chunks.push(Buffer.from(value))}
    const data=JSON.parse(Buffer.concat(chunks).toString('utf8'));
    const products=data?.data?.searchInfo?.storeProductInfos;
    if(!Array.isArray(products))return send(502,{error:'Unexpected catalogue format'});
    const fields=['name','productName','title','shownPrice','regularPrice','status','unit','unitAmount','barcode','ean','gtin','barcodeNumber','barcodes','crmDiscountTags'];
    return send(200,{data:{searchInfo:{storeProductInfos:products.slice(0,20).filter(p=>p&&typeof p==='object').map(p=>Object.fromEntries(fields.filter(k=>Object.hasOwn(p,k)).map(k=>[k,p[k]])))}}});
  }catch(e){return send(502,{error:'Upstream unavailable or returned invalid data'})}finally{inFlight=false}
});
server.requestTimeout=15000;server.headersTimeout=10000;
server.listen(port,'127.0.0.1',()=>console.log('Migros connector listening on http://127.0.0.1:'+port+'/migros/search; allowed origin: '+origin));
