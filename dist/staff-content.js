const $ = selector => document.querySelector(selector);
const endpoint = '/api/staff/content';
const template = $('#editor-template');
let state;
let lineup = [];
let lineupDirty = false;
let saving = false;
const mounted = [];

async function request(options) {
  const response = await fetch(endpoint,{cache:'no-store',...options});
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || 'Could not load or save the menu.');
  return body;
}
async function save(data, status, update) {
  if (saving) return;
  saving = true;
  data.set('revision',state.revision);
  const controls = [...document.querySelectorAll('#editors button, #editors input, #editors select, #editors textarea')].filter(control=>!control.disabled);
  for (const control of controls) control.disabled = true;
  status.textContent = 'Saving…';
  try {
    state = await request({method:'PUT',body:data});
    update();
    status.textContent = 'Saved. Your changes are live.';
  } catch (error) {
    status.textContent = error.message;
  } finally {
    saving = false;
    for (const control of controls) control.disabled = false;
    renderLineup();
  }
}
const byId = id => state.items.find(item=>item.id===id);
function el(tag,text) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  return node;
}
function button(text,action) {
  const control = el('button',text);
  control.type = 'button';
  control.className = 'plain';
  control.addEventListener('click',action);
  return control;
}
function options(select,items,grouped = false) {
  const selected = select.value;
  const groups = new Map();
  select.replaceChildren();
  for (const item of items) {
    if (!grouped) {
      select.add(new Option(item.name,item.id));
      continue;
    }
    if (!groups.has(item.section)) {
      const group = el('optgroup');
      group.label = item.section;
      groups.set(item.section,group);
      select.append(group);
    }
    groups.get(item.section).append(new Option(item.name,item.id));
  }
  if (items.some(item=>item.id===selected)) select.value = selected;
}
function renderLineup() {
  const candidates = $('#hero-candidates');
  options(candidates,state.items.filter(item=>!lineup.includes(item.id)),true);
  $('#hero-add').disabled = !candidates.options.length || saving;
  $('#hero-order').replaceChildren(...lineup.map((id,index)=>{
    const line = el('li');
    const name = byId(id)?.name || id;
    line.append(el('span',name));
    const actions = el('div');
    const move = (offset,label) => {
      const control = button(label,()=> {
        const target = index + offset;
        [lineup[index],lineup[target]] = [lineup[target],lineup[index]];
        lineupDirty = true;
        renderLineup();
      });
      control.disabled = saving || index + offset < 0 || index + offset >= lineup.length;
      control.setAttribute('aria-label',label+' '+name);
      return control;
    };
    const remove = button('Remove',()=> {
      lineup.splice(index,1);
      lineupDirty = true;
      renderLineup();
    });
    remove.disabled = saving || lineup.length === 1;
    remove.setAttribute('aria-label','Remove '+name+' from hero');
    actions.append(move(-1,'Up'),move(1,'Down'),remove);
    line.append(actions);
    return line;
  }));
  candidates.disabled = !candidates.options.length || saving;
}
$('#hero-add').addEventListener('click',()=>{
  const id = $('#hero-candidates').value;
  if (!id || lineup.includes(id)) return;
  lineup.push(id);
  lineupDirty = true;
  renderLineup();
});
$('#hero-lineup').addEventListener('submit',event=>{
  event.preventDefault();
  const data = new FormData();
  data.set('action','lineup');
  data.set('lineup',JSON.stringify(lineup));
  save(data,$('#hero-result'),()=>{
    lineupDirty = false;
    refreshEditors();
  });
});
$('#category-form').addEventListener('submit', event=>{
  event.preventDefault();
  const form = event.currentTarget;
  const data = new FormData(form);
  data.set('action','category');
  save(data,$('#category-result'),()=>{
    form.reset();
    refreshEditors();
  });
});
const categoryVisibility = $('#category-visibility');
function populateCategoryVisibility() {
  const control = categoryVisibility.elements.category;
  options(control,state.categories.map(category=>({id:category.name,name:category.name+(category.visible ? '' : ' (Hidden)')})));
  categoryVisibility.elements.visible.checked = state.categories.find(category=>category.name===control.value)?.visible ?? true;
}
categoryVisibility.elements.category.addEventListener('change',populateCategoryVisibility);
categoryVisibility.addEventListener('submit',event=>{
  event.preventDefault();
  const data = new FormData(categoryVisibility);
  data.set('action','category-visibility');
  data.set('visible',String(categoryVisibility.elements.visible.checked));
  save(data,$('#category-visibility-result'),refreshEditors);
});
function refreshEditors() {
  populateCategoryVisibility();
  if (!lineupDirty) lineup = state.hero.map(item=>item.id);
  for (const refresh of mounted) refresh();
}
function mount(target, kind) {
  const hero = kind === 'hero';
  const offer = kind === 'offer';
  const menu = kind === 'menu';
  const root = template.content.firstElementChild.cloneNode(true);
  const selector = root.querySelector('.editor-choose select');
  const fresh = root.querySelector('.editor-new');
  const form = root.querySelector('form');
  const image = root.querySelector('img');
  const title = root.querySelector('h3');
  const result = root.querySelector('.editor-result');
  const {name,photo,price,description,section,active} = form.elements;
  const components = root.querySelector('.combo-lines');
  const comboChoice = root.querySelector('.combo-choice');
  let preview;
  let dirty = false;
  let creating = false;
  let lines = [];
  const available = () => hero ? state.hero : offer ? state.offers : state.items;
  fresh.hidden = hero;
  fresh.textContent = offer ? 'New offer' : 'Add item';
  root.querySelector('.editor-name').hidden = hero;
  root.querySelector('.price-help').hidden = offer;
  root.querySelector('.combo-editor').hidden = !offer;
  root.querySelector('.editor-active').hidden = hero;
  if (menu) root.querySelector('.editor-active-label').textContent = 'Show this item on website';
  name.required = !hero;
  price.required = offer;
  root.querySelector('.editor-category').hidden = !menu;
  section.required = menu;

  function setPhoto(src, alt) {
    if (src) image.src = src; else image.removeAttribute('src');
    image.hidden = !src;
    image.alt = src ? alt : '';
  }
  function previewPhoto() {
    const current = creating ? null : available().find(item=>item.id===selector.value);
    const photoItem = offer && !current?.photo && !current?.image ? byId(lines[0]?.id) : current;
    const src = photoItem?.photo || (photoItem?.image ? '/assets/' + photoItem.image + '.webp' : '');
    setPhoto(preview || src, current?.name || 'Photo preview');
  }
  function renderComponents() {
    if (!offer) return;
    options(comboChoice,state.items.filter(item=>!lines.some(line=>line.id===item.id)),true);
    components.replaceChildren(...lines.map(line=>{
      const row = el('div');
      row.className = 'combo-line';
      const label = el('label',byId(line.id)?.name || line.id);
      const input = el('input');
      input.type = 'number';
      input.min = '1';
      input.max = '20';
      input.step = '1';
      input.required = true;
      input.value = line.quantity;
      input.setAttribute('aria-label','Quantity for '+label.textContent);
      input.addEventListener('input',()=>{line.quantity = Number(input.value);});
      label.append(input);
      row.append(label,button('Remove',()=>{
        lines = lines.filter(other=>other.id!==line.id);
        dirty = true;
        renderComponents();
      }));
      return row;
    }));
    previewPhoto();
  }
  function populate() {
    if (preview) URL.revokeObjectURL(preview);
    preview = undefined;
    form.reset();
    photo.setCustomValidity('');
    const item = creating ? null : available().find(product=>product.id===selector.value);
    title.textContent = creating ? (offer ? 'New offer' : 'New menu item') : item?.name || '';
    name.value = item?.name || '';
    price.value = item?.price ?? '';
    description.value = item?.description || '';
    active.checked = item?.active !== false;
    photo.required = menu && creating;
    if (menu && item) section.value = item.section;
    lines = (item?.components || []).map(({id,quantity})=>({id,quantity}));
    renderComponents();
    previewPhoto();
    dirty = false;
  }
  function refresh() {
    const list = available();
    if (menu) options(section,state.categories.map(category=>({id:category.name,name:category.name})));
    const choices = list.map(item=>({...item,name:item.name+(item.active === false ? ' (Hidden)' : '')}));
    options(selector,creating ? [...choices,{id:'new',name:offer?'New offer':'New menu item'}] : choices,menu && !creating);
    if (creating) selector.value = 'new';
    if (!dirty) populate();
  }
  selector.addEventListener('change',()=>{
    creating = selector.value==='new';
    refresh();
    populate();
    result.textContent = '';
  });
  fresh.addEventListener('click',()=>{
    creating = true;
    refresh();
    populate();
    result.textContent = '';
  });
  form.addEventListener('input',()=>{dirty = true;});
  photo.addEventListener('change',()=>{
    if (preview) URL.revokeObjectURL(preview);
    const file = photo.files[0];
    photo.setCustomValidity(file?.size > 4 * 1024 * 1024 ? 'Choose a photo of 4 MB or smaller.' : '');
    preview = file && photo.checkValidity() ? URL.createObjectURL(file) : undefined;
    previewPhoto();
  });
  root.querySelector('.combo-add').addEventListener('click',()=>{
    if (!comboChoice.value) return;
    lines.push({id:comboChoice.value,quantity:1});
    dirty = true;
    renderComponents();
  });
  form.addEventListener('submit',event=>{
    event.preventDefault();
    const data = new FormData(form);
    data.set('action',offer?'offer':'item');
    data.set('key',hero?'hero-'+selector.value:selector.value);
    if (!menu) data.delete('section');
    if (menu) data.set('active',String(active.checked));
    if (hero) data.delete('name');
    if (offer) {
      data.set('components',JSON.stringify(lines));
      data.set('active',String(active.checked));
    }
    const wasNew = creating;
    save(data,result,()=>{
      creating = false;
      dirty = false;
      refreshEditors();
      if (wasNew) {
        selector.value = available().at(-1).id;
        populate();
      }
    });
  });
  target.append(root);
  mounted.push(refresh);
  refresh();
}

try {
  state = await request();
  mount($('#hero-details'),'hero');
  mount($('#offer-details'),'offer');
  mount($('#menu-details'),'menu');
  refreshEditors();
  renderLineup();
  $('#editor-status').textContent = '';
  $('#editors').hidden = false;
} catch (error) {
  $('#editor-status').textContent = error.message;
}
