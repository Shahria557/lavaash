const json = (body, status = 200) => Response.json(body, {
  status, headers: {'Cache-Control':'no-store', 'X-Content-Type-Options':'nosniff'}
});
const stages = {
  Received: ['Accepted', 'Cancelled'],
  Accepted: ['Preparing', 'Cancelled'],
  Preparing: ['Ready', 'Cancelled'],
  Ready: ['Completed', 'Cancelled'],
  Completed: [],
  Cancelled: []
};
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const pathFor = id => 'orders/' + id;
const message = (error, code) => json({error}, code);
const trimmed = (value, limit) => typeof value === 'string' && value.trim().length <= limit ? value.trim() : '';
const safeReceipt = order => ({id:order.id, key:order.key, status:order.status, subtotal:order.subtotal});
const signedIn = request => request.headers.get('oai-authenticated-user-id');
async function digest(value) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(bytes)].map(byte => byte.toString(16).padStart(2,'0')).join('');
}
async function isOwner(request) {
  const email = request.headers.get('oai-authenticated-user-email')?.trim().toLowerCase();
  return Boolean(signedIn(request) && email && await digest(email) === ownerHash);
}
async function input(request) {
  if (Number(request.headers.get('Content-Length')) > 16000) return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder();
  let size = 0;
  let text = '';
  try {
    for (;;) {
      const {value, done} = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 16000) {
        await reader.cancel();
        return null;
      }
      text += decoder.decode(value, {stream:true});
    }
    return JSON.parse(text + decoder.decode());
  } catch { return null; }
}
function isOrderRetry(saved, proof, customer, selections) {
  return saved?.retryHash === proof &&
    Object.entries(customer).every(([key,value]) => saved[key] === value) &&
    selections.length === saved.items.length && selections.every((line,i) =>
      line?.id === saved.items[i].id && line.quantity === saved.items[i].quantity);
}
async function submit(request, bucket) {
  const body = await input(request);
  if (!body || typeof body.id !== 'string' || !uuid.test(body.id) || typeof body.retryKey !== 'string' || !uuid.test(body.retryKey) || !Array.isArray(body.items) || !body.items.length) {
    return message('Add menu items to your bag before checking out.', 400);
  }
  const id = body.id.toLowerCase();
  const name = trimmed(body.name, 80);
  const phone = trimmed(body.phone, 30);
  const method = body.method;
  const address = method === 'delivery' ? trimmed(body.address, 240) : '';
  const notes = trimmed(body.notes, 240);
  const phoneDigits = phone.replace(/\D/g, '');
  if (!name || phoneDigits.length < 7 || phoneDigits.length > 16 || !['pickup', 'delivery'].includes(method) || (method === 'delivery' && !address)) {
    return message('Enter your name, phone and delivery address if applicable.', 400);
  }
  const requestDetails = {name, phone, method, address, notes};
  const retryHash = await digest(body.retryKey.toLowerCase());
  const key = pathFor(id);
  const previous = await bucket.get(key);
  if (previous) {
    const saved = await previous.json();
    return isOrderRetry(saved,retryHash,requestDetails,body.items)
      ? json(safeReceipt(saved)) : message('This order reference has already been used.',409);
  }
  const {changes} = await readContent(bucket);
  const live = shopContent(changes);
  const allowed = new Map([...live.items,...live.offers].filter(item=>item.price !== null).map(item=>[item.id,item]));
  const seen = new Set();
  const items = [];
  for (const line of body.items) {
    const item = allowed.get(line?.id);
    const quantity = line?.quantity;
    if (!item || !Number.isInteger(quantity) || quantity < 1 || quantity > 20 || seen.has(item.id)) {
      return message('Check the quantities and availability in your bag.', 400);
    }
    if (line.unitPrice !== undefined && line.unitPrice !== item.price) {
      return message('Menu prices changed. Refresh and review your bag before ordering.',409);
    }
    seen.add(item.id);
    const lineItem = {id:item.id, name:item.name, quantity, price:item.price};
    if (item.components?.length) lineItem.components = item.components;
    items.push(lineItem);
  }
  const subtotal = items.reduce((sum, item) => sum + item.price * item.quantity, 0);
  const timestamp = new Date().toISOString();
  const order = {id, key:crypto.randomUUID(), customer:null, ...requestDetails, items, subtotal, createdAt:timestamp, updatedAt:timestamp, status:'Received', retryHash};
  const inserted = await bucket.put(key, JSON.stringify(order), {
    onlyIf:{etagDoesNotMatch:'*'}, httpMetadata:{contentType:'application/json'}
  });
  if (inserted) return json(safeReceipt(order), 201);
  const existing = await bucket.get(key);
  const saved = await existing?.json();
  if (isOrderRetry(saved,retryHash,requestDetails,body.items)) return json(safeReceipt(saved));
  return message('This order reference has already been used.', 409);
}
async function tracking(request, url, bucket, id) {
  const record = await bucket.get(pathFor(id));
  const order = await record?.json();
  const proof = request.headers.get('X-Order-Receipt') ?? url.searchParams.get('key');
  if (!order || (order.customer && order.customer !== signedIn(request)) || order.key !== proof) return message('Order not found.', 404);
  return json(safeReceipt(order));
}
async function staff(request, url, bucket) {
  if (!(await isOwner(request))) return message('The order panel is available to the Site owner.', 403);
  if (url.pathname === '/api/staff/orders' && request.method === 'GET') {
    const cursor = url.searchParams.get('cursor') || undefined;
    const page = await bucket.list({prefix:'orders/', limit:40, cursor});
    const orders = (await Promise.all(page.objects.map(async object => {
      const record = await bucket.get(object.key);
      if (!record) return null;
      const {key, customer, requestHash, retryHash, ...order} = await record.json();
      return order;
    }))).filter(Boolean).sort((a,b) => b.createdAt.localeCompare(a.createdAt));
    return json({orders, cursor:page.truncated ? page.cursor : null});
  }
  const id = url.pathname.split('/').at(-1);
  if (request.method === 'PATCH' && uuid.test(id)) {
    const body = await input(request);
    const key = pathFor(id);
    const record = await bucket.get(key);
    if (!record) return message('Order not found.',404);
    const order = await record.json();
    if (!stages[order.status].includes(body?.status)) return message('That status is no longer available.',409);
    order.status = body.status;
    order.updatedAt = new Date().toISOString();
    const saved = await bucket.put(key, JSON.stringify(order), {onlyIf:{etagMatches:record.etag}});
    if (!saved) return message('This order changed. Refresh and try again.',409);
    return json({status:order.status});
  }
  return message('Not found.',404);
}
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    try {
      if (url.pathname.startsWith('/api/')) {
        if (['POST','PATCH'].includes(request.method) &&
            (request.headers.get('Origin') !== url.origin ||
             !request.headers.get('Content-Type')?.startsWith('application/json'))) return message('Invalid request.',403);
        if (!env.BUCKET) return message('Order storage is temporarily unavailable.',503);
        if (url.pathname === '/api/health' && request.method === 'GET') {
          await env.BUCKET.list({prefix:'orders/',limit:1});
          return json({storage:'ready'});
        }
        if (url.pathname === '/api/menu' && request.method === 'GET') return json(shopContent((await readContent(env.BUCKET)).changes));
        if (url.pathname === '/api/staff/content') return await editContent(request,env.BUCKET,url);
        if (url.pathname === '/api/orders' && request.method === 'POST') return await submit(request, env.BUCKET);
        if (url.pathname.startsWith('/api/staff/orders')) return await staff(request,url,env.BUCKET);
        const id = url.pathname.split('/').at(-1);
        if (request.method === 'GET' && url.pathname.startsWith('/api/orders/') && uuid.test(id)) return await tracking(request,url,env.BUCKET,id);
        return message('Not found.',404);
      }
      if (!['GET','HEAD'].includes(request.method)) return message('Method not allowed.',405);
      if (url.pathname.startsWith('/menu-photos/')) return await serveMenuPhoto(request, env.BUCKET, url.pathname);
      const isPanel = url.pathname === '/staff' || url.pathname === '/staff/content';
      const ownerPage = isPanel || url.pathname === '/staff.js' || url.pathname === '/staff/content.js';
      if (ownerPage && !(await isOwner(request))) {
        if (isPanel && !signedIn(request)) {
          return new Response(null, {status:303, headers:{Location:'/signin-with-chatgpt?return_to=' + encodeURIComponent(url.pathname),'Cache-Control':'no-store'}});
        }
        return message('The order panel is available to the Site owner.',403);
      }
      const asset = Object.hasOwn(assets,url.pathname) ? assets[url.pathname] : undefined;
      if (!asset) return message('Not found.',404);
      const [type, body] = asset;
      const contents = type.startsWith('image/') ? Uint8Array.from(atob(body), character => character.charCodeAt(0)) : body;
      return new Response(request.method === 'HEAD' ? null : contents, {headers:{
        'Content-Type':type, 'Cache-Control':type.startsWith('image/') ? 'public, max-age=86400' : ownerPage ? 'no-store' : 'no-cache',
        'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'
      }});
    } catch {
      return message('The service is temporarily unavailable. Please try again.',503);
    }
  }
};
const ownerHash = '6eae3fe32e30aea5153705c6dec95fc46962200e6c0d0503a1a5fafc67931cb8';
