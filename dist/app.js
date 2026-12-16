import {catalog as defaultCatalog, combo as defaultCombo, featuredIds} from './catalog.js';

let menu;
try {
  const response = await fetch('/api/menu', {cache:'no-store'});
  if (response.ok) menu = await response.json();
} catch { /* Default menu remains available if content storage is offline. */ }
const catalog = menu?.items ?? defaultCatalog;
const offers = menu?.offers ?? [defaultCombo];
const $ = selector => document.querySelector(selector);
const money = price => '৳' + price.toLocaleString('en-BD');
const byId = new Map([...catalog, ...offers].map(item => [item.id, item]));
const read = key => { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } };
const write = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch {} };
const bag = new Map();
for (const [id, count] of Object.entries(read('lavaash-bag') || {})) {
  if (byId.get(id)?.price && Number.isInteger(count) && count > 0 && count <= 20) bag.set(id, count);
}
let last = read('lavaash-receipt');
let draft = null;
let category = 'All';
const featuredItems = menu?.hero ?? featuredIds.map(id => byId.get(id));
let featured = featuredItems[0];
const photoFor = item => item.photo || '/assets/' + item.image + '.webp';
const showDescription = (target, description) => {
  target.textContent = description || '';
  target.hidden = !description;
};
const element = (tag, text, className) => {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
};
function button(text, className, onClick) {
  const b = element('button', text, className);
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
}
function dish(item) {
  const article = element('article', null, 'dish');
  const image = element('img');
  image.alt = item.name;
  image.src = photoFor(item);
  image.loading = 'lazy';
  image.decoding = 'async';
  const content = element('div', null, 'dish-content');
  const footer = element('div', null, 'dish-foot');
  footer.append(element('strong', item.price === null ? 'MRP' : money(item.price)));
  const add = button('Add +', 'dark', () => change(item.id, 1));
  add.disabled = item.price === null;
  add.setAttribute('aria-label', add.disabled ? item.name + ' — ask Lavaäsh for price' : 'Add ' + item.name + ' to bag');
  if (add.disabled) add.title = 'Ask Lavaäsh for the price';
  footer.append(add);
  const details = element('div', '', 'dish-info');
  details.append(element('h4', item.name));
  if (item.description) details.append(element('p', item.description, 'dish-description'));
  content.append(details, footer);
  const openPhoto = button('', 'photo-button', () => showPhoto(item));
  openPhoto.setAttribute('aria-label', 'View larger photo of ' + item.name);
  openPhoto.append(image);
  article.append(openPhoto, content);
  return article;
}
const photo = $('#photo-preview');
$('#photo-close').addEventListener('click', () => photo.close());
function showPhoto(item) {
  $('#photo-title').textContent = item.name;
  const large = $('#photo-large');
  large.alt = item.name;
  large.src = photoFor(item);
  photo.showModal();
}
function renderMenu() {
  const query = $('#search').value.trim().toLowerCase();
  const results = catalog.filter(item => (category === 'All' || category === item.group) && (item.name + ' ' + item.section).toLowerCase().includes(query));
  $('#menu-count').textContent = results.length + (results.length === 1 ? ' item' : ' items');
  const sections = new Map();
  for (const item of results) {
    if (!sections.has(item.section)) sections.set(item.section, []);
    sections.get(item.section).push(item);
  }
  $('#menu-grid').replaceChildren(...Array.from(sections, ([name, items]) => {
    const section = element('section', null, 'menu-section');
    const grid = element('div', null, 'grid');
    grid.append(...items.map(dish));
    section.append(element('h3', name), grid);
    return section;
  }));
  const empty = $('#empty');
  empty.hidden = results.length > 0;
  empty.textContent = query ? 'No dishes match your search.' : 'No dishes in this category yet.';
}
const filterButtons = [];
const menuGroups = menu?.categories?.map(category=>category.group) ?? catalog.map(item=>item.group);
for (const value of ['All', ...new Set(menuGroups)]) {
  const control = button(value, '', () => {
    category = value;
    for (const b of filterButtons) b.setAttribute('aria-pressed', String(b.textContent === value));
    renderMenu();
  });
  control.setAttribute('aria-pressed', String(value === 'All'));
  filterButtons.push(control);
  $('#filters').append(control);
}
$('#search').addEventListener('input', renderMenu);
const categoriesByHero = new Map(featuredIds.map((id,index)=>[id,['Burgers','Tacos','Waffles','Rice Platters'][index]]));
const choices = $('.choices');
const features = featuredItems.map((item,index) => {
  const control = button(categoriesByHero.get(item.id) || item.name, '', () => {
    showFeature(index);
    scheduleRotation();
  });
  control.dataset.feature = index;
  return control;
});
choices.replaceChildren(...features);
const playButton = $('#spot-play');
const featuredAdd = $('#spot-add');
const motion = matchMedia('(prefers-reduced-motion: reduce)');
let activeFeature = 0;
let rotating = !motion.matches;
let rotationTimer;
let hovering = false;

function showFeature(index) {
  activeFeature = index;
  featured = featuredItems[index];
  $('#spot-image').src = photoFor(featured);
  $('#spot-image').alt = 'Serving inspiration for ' + featured.name;
  $('#spot-name').textContent = featured.name;
  $('#spot-price').textContent = featured.price === null ? 'MRP' : money(featured.price);
  featuredAdd.disabled = featured.price === null;
  showDescription($('#spot-description'),featured.description);
  for (const [i, control] of features.entries()) {
    control.setAttribute('aria-pressed', String(i === index));
  }
}
function scheduleRotation() {
  clearTimeout(rotationTimer);
  playButton.dataset.playing = String(rotating);
  playButton.setAttribute('aria-label', rotating ? 'Pause featured dishes' : 'Play featured dishes');
  if (featuredItems.length < 2 || !rotating || hovering || document.activeElement === featuredAdd || document.hidden) return;
  rotationTimer = setTimeout(() => {
    showFeature((activeFeature + 1) % featuredItems.length);
    scheduleRotation();
  }, 2000);
}
playButton.addEventListener('click', () => {
  rotating = !rotating;
  scheduleRotation();
});
featuredAdd.addEventListener('pointerenter', event => {
  if (event.pointerType !== 'mouse') return;
  hovering = true;
  scheduleRotation();
});
featuredAdd.addEventListener('pointerleave', () => {
  hovering = false;
  scheduleRotation();
});
featuredAdd.addEventListener('focusin', scheduleRotation);
featuredAdd.addEventListener('focusout', () => queueMicrotask(scheduleRotation));
document.addEventListener('visibilitychange', scheduleRotation);
motion.addEventListener('change', event => {
  rotating = !event.matches;
  scheduleRotation();
});
if (featuredItems.length) {
  showFeature(0);
} else {
  $('.spotlight').hidden = true;
}
playButton.hidden = featuredItems.length < 2;
choices.hidden = featuredItems.length < 2;
scheduleRotation();
featuredAdd.addEventListener('click', () => change(featured.id, 1));
function renderOffers() {
  $('#offers').hidden = !offers.length;
  const cards = offers.map(offer => {
    const card = element('article', '', 'offer-card');
    const photo = element('img');
    photo.src = photoFor(offer);
    photo.alt = offer.name;
    photo.loading = 'lazy';
    const details = element('div', '', 'offer-copy');
    details.append(element('h3',offer.name));
    if (offer.description) details.append(element('p',offer.description));
    if (offer.components?.length) {
      const list = element('ul', '', 'offer-items');
      for (const item of offer.components) list.append(element('li',item.quantity + ' × ' + item.name));
      details.append(list);
    }
    const actions = element('div', '', 'offer-actions');
    const add = button('Add to bag','dark',()=>change(offer.id,1));
    add.setAttribute('aria-label','Add ' + offer.name + ' to bag');
    actions.append(element('strong',money(offer.price)),add);
    details.append(actions);
    card.append(photo,details);
    return card;
  });
  $('#offer-list').replaceChildren(...cards);
}
renderOffers();
const bagNotice = $('#announcement');
const cartNotice = $('#cart-notice');
let bagNoticeTimer;
function announceBagChange(item, quantity, added) {
  clearTimeout(bagNoticeTimer);
  bagNotice.classList.add('visually-hidden');
  cartNotice.classList.add('visually-hidden');
  const notice = cart.open ? cartNotice : bagNotice;
  notice.textContent = added ? 'Added to bag: ' + item.name : item.name + ' — ' + quantity + ' in bag';
  if (added) notice.classList.remove('visually-hidden');
  bagNoticeTimer = setTimeout(() => {
    notice.classList.add('visually-hidden');
    notice.textContent = '';
  }, 2400);
}
function change(id, delta) {
  const previous = bag.get(id) || 0;
  const next = Math.max(0, Math.min(20, previous + delta));
  if (next === previous) return;
  if (next) bag.set(id, next); else bag.delete(id);
  write('lavaash-bag', Object.fromEntries(bag));
  announceBagChange(byId.get(id), next, next > previous);
  renderBag();
}
function renderBag() {
  let count = 0;
  let subtotal = 0;
  const lines = [];
  for (const [id, quantity] of bag) {
    const item = byId.get(id);
    count += quantity;
    subtotal += quantity * item.price;
    const stepper = element('div', null, 'stepper');
    const minus = button('−', 'plain', () => change(id, -1));
    const plus = button('+', 'plain', () => change(id, 1));
    minus.setAttribute('aria-label', 'Remove one ' + item.name);
    plus.setAttribute('aria-label', 'Add one ' + item.name);
    plus.disabled = quantity === 20;
    stepper.append(minus, element('span', String(quantity)), plus);
    const row = element('div', null, 'basket-line');
    const description = element('div');
    description.append(element('strong', item.name), element('div', money(quantity * item.price)));
    row.append(description, stepper);
    lines.push(row);
  }
  $('#count').textContent = count;
  $('#subtotal').textContent = money(subtotal);
  $('#checkout').hidden = count === 0;
  $('#cart-items').replaceChildren(...(lines.length ? lines : [element('p', 'Your bag is empty.', 'cart-message')]));
  $('#receipt').hidden = !last;
}
const cart = $('#cart');
$('#cart-open').addEventListener('click', () => cart.showModal());
$('#cart-close').addEventListener('click', () => cart.close());
const form = $('#order');
function showAddress() {
  const delivery = form.elements.method.value === 'delivery';
  $('#address').hidden = !delivery;
  form.elements.address.required = delivery;
}
form.elements.method.addEventListener('change', showAddress);
async function request(url, options) {
  const response = await fetch(url, options);
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || 'Something went wrong. Please try again.');
  return body;
}
function showReceipt(order) {
  $('#receipt-message').textContent = 'Order ' + order.id.slice(0, 8).toUpperCase() + ' · ' + order.status;
}
form.addEventListener('submit', async event => {
  event.preventDefault();
  if (!bag.size) return;
  const payload = {...Object.fromEntries(new FormData(form)), items: [...bag].map(([id, quantity]) => ({id,quantity,unitPrice:byId.get(id).price}))};
  if (payload.method === 'pickup') payload.address = '';
  const snapshot = JSON.stringify(payload);
  if (draft?.snapshot !== snapshot) draft = {snapshot, id: crypto.randomUUID(), retryKey: crypto.randomUUID()};
  const submit = $('#submit');
  submit.disabled = true;
  $('#order-result').textContent = 'Submitting order…';
  try {
    const order = await request('/api/orders', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({...payload, id:draft.id, retryKey:draft.retryKey})});
    last = order;
    write('lavaash-receipt', last);
    bag.clear();
    write('lavaash-bag', {});
    draft = null;
    form.reset();
    showAddress();
    renderBag();
    showReceipt(order);
    $('#track').focus();
  } catch (error) {
    $('#order-result').textContent = error.message;
  } finally {
    submit.disabled = false;
  }
});
$('#track').addEventListener('click', async () => {
  if (!last) return;
  const track = $('#track');
  track.disabled = true;
  try {
    last = await request('/api/orders/' + last.id, {headers:{'X-Order-Receipt':last.key}});
    write('lavaash-receipt', last);
    showReceipt(last);
  } catch (error) {
    $('#receipt-message').textContent = error.message;
  } finally {
    track.disabled = false;
  }
});
if (last) showReceipt(last);
renderMenu();
renderBag();
