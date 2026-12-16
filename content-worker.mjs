const contentKey = 'menu-content/v1';
const uploadLimit = 4 * 1024 * 1024;
const originals = catalog.filter(item => item.id !== offerId);
const defaultCategories = new Map(originals.map(item => [item.section,item.group]));
function menuCategories(changes) {
  return new Map([...defaultCategories,...(changes.categories || []).map(name=>[name,name])]);
}
const originalOffer = catalog.find(item => item.id === offerId);
const uploadedPhoto = /^\/menu-photos\/[a-f0-9]{64}$/;

async function readContent(bucket) {
  const record = await bucket.get(contentKey);
  return {changes:record ? await record.json() : {}, revision:record?.etag || ''};
}

function shopContent(changes, owner = false) {
  const items = [...originals, ...Object.values(changes.products || {})].map(item => ({...item, ...changes[item.id]}));
  const byId = new Map(items.map(item => [item.id,item]));
  const hidden = new Set(changes.hiddenCategories || []);
  const isVisible = item => item.active !== false && !hidden.has(item.section);
  const offers = [originalOffer, ...Object.values(changes.promotions || {})].map(offer => {
    const merged = {...offer,...changes[offer.id]};
    const components = (merged.components || []).map(line => ({...line,name:byId.get(line.id)?.name || line.id}));
    const first = byId.get(components[0]?.id);
    return {
      ...merged,
      components,
      photo:merged.photo || (!merged.image && first ? first.photo || '/assets/' + first.image + '.webp' : undefined)
    };
  });
  return {
    items:owner ? items : items.filter(isVisible),
    categories:[...menuCategories(changes)]
      .filter(([name])=>owner || !hidden.has(name))
      .map(([name,group])=>({name,group,visible:!hidden.has(name)})),
    offers:owner ? offers : offers.filter(offer => offer.active !== false &&
      offer.components.every(line => byId.has(line.id) && isVisible(byId.get(line.id)))),
    hero:(changes.featured || featuredIds).map(id => byId.get(id)).filter(item=>item && (owner || isVisible(item)))
      .map(item => ({...item,...changes['hero-' + item.id]}))
  };
}

async function serveMenuPhoto(request, bucket, pathname) {
  if (!uploadedPhoto.test(pathname) || !bucket) return message('Photo not found.',404);
  const key = pathname.slice(1);
  const photo = request.method === 'HEAD' ? await bucket.head(key) : await bucket.get(key);
  if (!photo) return message('Photo not found.',404);
  return new Response(request.method === 'HEAD' ? null : photo.body,{headers:{
    'Content-Type':photo.httpMetadata.contentType,
    'Cache-Control':'public, max-age=31536000, immutable',
    'X-Content-Type-Options':'nosniff'
  }});
}

function imageType(bytes) {
  const at = (offset, values) => values.every((byte,index) => bytes[offset+index] === byte);
  if (at(0,[255,216,255])) return 'image/jpeg';
  if (at(0,[137,80,78,71,13,10,26,10])) return 'image/png';
  if (at(0,[82,73,70,70]) && at(8,[87,69,66,80])) return 'image/webp';
  return null;
}
class ContentInput extends Error {
  constructor(text, status = 400) {
    super(text);
    this.status = status;
  }
}
async function savePhoto(file, bucket) {
  if (!file || typeof file === 'string' || !file.size) return undefined;
  if (file.size > uploadLimit) throw new ContentInput('Upload a photo of 4 MB or smaller.',413);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const contentType = imageType(bytes);
  if (!contentType) throw new ContentInput('Choose a JPG, PNG, or WebP image.');
  const hash = await crypto.subtle.digest('SHA-256',bytes);
  const slug = [...new Uint8Array(hash)].map(byte=>byte.toString(16).padStart(2,'0')).join('');
  const path = 'menu-photos/' + slug;
  await bucket.put(path,bytes,{httpMetadata:{contentType}});
  return '/' + path;
}
function priceInput(form, required) {
  const raw = form.get('price');
  if (raw === '' && !required) return null;
  if (typeof raw !== 'string' || !/^\d{1,5}$/.test(raw) || Number(raw) < 1) {
    throw new ContentInput('Enter a whole-taka price between 1 and 99,999.');
  }
  return Number(raw);
}
function arrayInput(form, field) {
  const text = form.get(field);
  try {
    const value = JSON.parse(text);
    if (Array.isArray(value)) return value;
  } catch {}
  throw new ContentInput('Check the selected menu items and try again.');
}
async function applyEditorForm(form, bucket, current) {
  const state = shopContent(current,true);
  const ids = new Set(state.items.map(item=>item.id));
  const changes = {...current};
  const action = form.get('action') || 'item';

  const categories = menuCategories(current);
  if (action === 'category-visibility') {
    const category = form.get('category');
    const visible = form.get('visible');
    if (!categories.has(category) || !['true','false'].includes(visible)) throw new ContentInput('Choose a category and its visibility.');
    const hidden = new Set(changes.hiddenCategories || []);
    if (visible === 'true') hidden.delete(category); else hidden.add(category);
    changes.hiddenCategories = [...hidden];
    return changes;
  }
  if (action === 'category') {
    const name = trimmed(form.get('name'),60).replace(/\s+/g,' ');
    if (!name) throw new ContentInput('Enter a category name of up to 60 characters.');
    const names = ['All',...categories.keys(),...categories.values()];
    if (names.some(existing=>existing.toLowerCase()===name.toLowerCase())) {
      throw new ContentInput('That category already exists.',409);
    }
    changes.categories = [...(current.categories || []),name];
    return changes;
  }

  if (action === 'lineup') {
    const lineup = arrayInput(form,'lineup');
    if (!lineup.length || new Set(lineup).size !== lineup.length || !lineup.every(id=>ids.has(id))) {
      throw new ContentInput('Choose at least one menu item. Use each item once.');
    }
    changes.featured = lineup;
    return changes;
  }

  const key = form.get('key');
  if (typeof key !== 'string') throw new ContentInput('Choose an item to edit.');
  const creating = key === 'new';
  const description = form.get('description');
  if (typeof description !== 'string' || description.trim().length > 280) {
    throw new ContentInput('Enter a description of up to 280 characters.');
  }
  const enteringName = action === 'offer' || (action === 'item' && form.has('name'));
  const name = enteringName ? trimmed(form.get('name'),100) : '';
  if (enteringName && !name) throw new ContentInput('Enter a name of up to 100 characters.');
  const price = priceInput(form, action === 'offer');
  const details = {description:description.trim()};
  if (action === 'item' && !key.startsWith('hero-') && form.has('active')) details.active = form.get('active') === 'true';

  if (action === 'offer') {
    const existing = state.offers.find(offer=>offer.id===key);
    if (!creating && !existing) throw new ContentInput('Offer not found.',404);
    const components = arrayInput(form,'components');
    const distinct = new Set();
    for (const component of components) {
      if (!ids.has(component?.id) || !Number.isInteger(component.quantity) ||
          component.quantity < 1 || component.quantity > 20 || distinct.has(component.id)) {
        throw new ContentInput('Choose each combo item once and enter a quantity from 1 to 20.');
      }
      distinct.add(component.id);
    }
    if (components.length < 2 && (creating || components.length || existing.components?.length)) {
      throw new ContentInput('Choose at least two different items for the combo.');
    }
    const photo = await savePhoto(form.get('photo'),bucket);
    const id = creating ? 'offer-' + crypto.randomUUID() : key;
    const entry = {...changes[id],...details,name,price,active:form.get('active')==='true',
      components:components.map(({id,quantity})=>({id,quantity}))};
    if (photo) entry.photo = photo;
    if (creating) changes.promotions = {...changes.promotions,[id]:{id}};
    changes[id] = entry;
    return changes;
  }

  const hero = key.startsWith('hero-');
  const id = hero ? key.slice(5) : key;
  if (action !== 'item' || (!creating && !ids.has(id)) ||
      (hero && !state.hero.some(item=>item.id===id))) throw new ContentInput('Item not found.',404);
  const section = form.get('section');
  if ((creating || (!hero && form.has('section'))) && !categories.has(section)) {
    throw new ContentInput('Choose a menu category.');
  }
  const photo = await savePhoto(form.get('photo'),bucket);
  if (creating) {
    if (!photo || !name) throw new ContentInput('Enter a name and upload a photo for the new item.');
    const productId = 'item-' + crypto.randomUUID();
    changes.products = {...changes.products,[productId]:{id:productId,name,section,group:categories.get(section),price,photo,...details}};
    return changes;
  }
  const entry = {...changes[key],...details};
  if (photo) entry.photo = photo;
  if (name) entry.name = name;
  if (!hero && form.has('section')) Object.assign(entry,{section,group:categories.get(section)});
  changes[key] = entry;
  changes[id] = {...changes[id],price};
  return changes;
}

async function editContent(request, bucket, url) {
  if (!(await isOwner(request))) return message('The content editor is available to the Site owner.',403);
  const current = await readContent(bucket);
  if (request.method === 'GET') return json({...shopContent(current.changes,true), revision:current.revision});
  if (request.method !== 'PUT') return message('Method not allowed.',405);
  if (request.headers.get('Origin') !== url.origin || !request.headers.get('Content-Type')?.startsWith('multipart/form-data')) {
    return message('Invalid request.',403);
  }
  if (Number(request.headers.get('Content-Length')) > uploadLimit + 32768) return message('Upload a photo of 4 MB or smaller.',413);
  let form;
  try { form = await request.formData(); } catch { return message('Invalid form.',400); }
  if (form.get('revision') !== current.revision) return message('The menu changed. Refresh the editor and try again.',409);
  let changes;
  try {
    changes = await applyEditorForm(form,bucket,current.changes);
  } catch (error) {
    if (error instanceof ContentInput) return message(error.message,error.status);
    throw error;
  }
  const onlyIf = current.revision ? {etagMatches:current.revision} : {etagDoesNotMatch:'*'};
  const saved = await bucket.put(contentKey,JSON.stringify(changes),{onlyIf,httpMetadata:{contentType:'application/json'}});
  if (!saved) return message('The menu changed. Refresh the editor and try again.',409);
  return json({...shopContent(changes,true),revision:saved.etag});
}
