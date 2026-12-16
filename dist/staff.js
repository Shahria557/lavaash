const $ = selector => document.querySelector(selector);
const next = {Received:['Accepted','Cancelled'],Accepted:['Preparing','Cancelled'],Preparing:['Ready','Cancelled'],Ready:['Completed','Cancelled'],Completed:[],Cancelled:[]};
let cursor = null;
const add = (parent, tag, text) => {
  const el = document.createElement(tag);
  el.textContent = text;
  parent.append(el);
  return el;
};
async function api(url, options) {
  const response = await fetch(url, options);
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || 'Request failed.');
  return body;
}
function ticket(order) {
  const article = document.createElement('article');
  article.className = 'ticket';
  add(article,'h2',order.id.slice(0,8).toUpperCase() + ' · ' + order.status).style.fontSize = '1.5rem';
  add(article,'p',new Date(order.createdAt).toLocaleString() + ' · ' + order.method);
  add(article,'p',order.name + ' · ' + order.phone);
  if (order.address) add(article,'p',order.address);
  if (order.notes) add(article,'p',order.notes);
  const list = add(article,'ul','');
  for (const item of order.items) {
    const line = add(list,'li',item.quantity + ' × ' + item.name + ' · ৳' + (item.price * item.quantity));
    if (item.components?.length) {
      const combo = add(line,'ul','');
      for (const component of item.components) add(combo,'li',(component.quantity * item.quantity) + ' × ' + component.name);
    }
  }
  add(article,'strong','Items subtotal ৳' + order.subtotal);
  const actions = add(article,'div','');
  for (const status of next[order.status]) {
    const button = add(actions,'button',status);
    button.className = status === 'Cancelled' ? 'plain' : 'dark';
    button.addEventListener('click', async () => {
      if (status === 'Cancelled' && !confirm('Cancel this order?')) return;
      for (const action of actions.children) action.disabled = true;
      try {
        await api('/api/staff/orders/' + order.id, {method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({status})});
        article.replaceWith(ticket({...order,status}));
        $('#notice').textContent = 'Order updated to ' + status + '.';
      } catch (error) {
        $('#notice').textContent = error.message;
        for (const action of actions.children) action.disabled = false;
      }
    });
  }
  return article;
}
async function load(append = false) {
  $('#refresh').disabled = true;
  $('#more').disabled = true;
  $('#notice').textContent = 'Loading orders…';
  try {
    const result = await api('/api/staff/orders' + (append && cursor ? '?cursor=' + encodeURIComponent(cursor) : ''));
    cursor = result.cursor;
    const rows = result.orders.map(ticket);
    if (append) $('#orders').append(...rows); else $('#orders').replaceChildren(...rows);
    $('#more').hidden = !cursor;
    $('#notice').textContent = $('#orders').children.length ? '' : 'No orders yet.';
  } catch (error) {
    $('#notice').textContent = error.message;
  } finally {
    $('#refresh').disabled = false;
    $('#more').disabled = false;
  }
}
$('#refresh').addEventListener('click', () => load());
$('#more').addEventListener('click', () => load(true));
load();
