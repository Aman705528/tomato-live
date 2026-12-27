const list = document.querySelector('#restaurant-list');
const empty = document.querySelector('#empty-state');
const search = document.querySelector('#restaurant-search');
const count = document.querySelector('#results-count');
const state = document.querySelector('#service-state');
const stateLabel = document.querySelector('#service-label');
const dialog = document.querySelector('#menu-dialog');
const menuTitle = document.querySelector('#menu-title');
const menuItems = document.querySelector('#menu-items');
const menuEmpty = document.querySelector('#menu-empty');
const toast = document.querySelector('#toast');
let restaurants = [];
let toastTimer;

function showToast(message) {
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('show'), 2600);
}

function setServiceStatus(online, text) {
  state.classList.toggle('online', online);
  state.classList.toggle('offline', !online);
  stateLabel.textContent = text;
}

async function requestJson(url) {
  const response = await fetch(url, { headers: { accept: 'application/json' } });
  if (!response.ok) throw new Error('Request failed (' + response.status + ')');
  return response.json();
}

function visualFor(name) {
  const value = name.toLowerCase();
  if (/pizza|italian|pasta/.test(value)) return { emoji: '🍕', bg: '#f7e4d5', tag: 'OVEN FRESH' };
  if (/bake|cafe|coffee|dessert|sweet/.test(value)) return { emoji: '🥐', bg: '#f4e7d2', tag: 'BAKED WITH LOVE' };
  if (/south|idli|dosa|indian|spice/.test(value)) return { emoji: '🍛', bg: '#f5e5c9', tag: 'FULL OF FLAVOUR' };
  if (/burger|grill|sandwich/.test(value)) return { emoji: '🍔', bg: '#f4e0d2', tag: 'LOCAL FAVOURITE' };
  if (/salad|green|vegan/.test(value)) return { emoji: '🥗', bg: '#e7eddf', tag: 'FRESH PICK' };
  return { emoji: '🍅', bg: '#f8e6dd', tag: 'NEARBY & NICE' };
}

function renderRestaurants() {
  const query = search.value.trim().toLowerCase();
  const visible = restaurants.filter(restaurant => restaurant.name.toLowerCase().includes(query));
  list.replaceChildren();
  count.textContent = restaurants.length ? visible.length + (visible.length === 1 ? ' restaurant' : ' restaurants') : '';

  if (!visible.length) {
    list.hidden = true;
    empty.hidden = false;
    empty.querySelector('h3').textContent = restaurants.length ? 'No matches yet' : 'No restaurants yet';
    empty.querySelector('p').textContent = restaurants.length
      ? 'Try another search to find a local favourite.'
      : 'When restaurants are added to the menu, they\'ll show up here.';
    return;
  }

  empty.hidden = true;
  list.hidden = false;
  for (const restaurant of visible) {
    const visual = visualFor(restaurant.name);
    const card = document.createElement('article');
    card.className = 'restaurant-card';

    const art = document.createElement('div');
    art.className = 'card-art';
    art.style.setProperty('--art-bg', visual.bg);
    const tag = document.createElement('span');
    tag.className = 'card-tag';
    tag.textContent = visual.tag;
    const emoji = document.createElement('span');
    emoji.className = 'card-emoji';
    emoji.setAttribute('aria-hidden', 'true');
    emoji.textContent = visual.emoji;
    art.append(tag, emoji);

    const content = document.createElement('div');
    content.className = 'card-body';
    const title = document.createElement('h3');
    title.className = 'card-name';
    title.textContent = restaurant.name;
    const meta = document.createElement('div');
    meta.className = 'card-meta';
    const area = document.createElement('span');
    area.textContent = Number.isFinite(restaurant.lat) && Number.isFinite(restaurant.lng)
      ? restaurant.lat.toFixed(3) + ', ' + restaurant.lng.toFixed(3)
      : 'Local kitchen';
    const status = document.createElement('span');
    status.textContent = 'Menu available';
    meta.append(area, status);

    const footer = document.createElement('div');
    footer.className = 'card-footer';
    const note = document.createElement('span');
    note.className = 'card-note';
    note.textContent = 'A good thing is cooking.';
    const button = document.createElement('button');
    button.className = 'menu-button';
    button.type = 'button';
    button.textContent = 'See menu';
    button.addEventListener('click', () => openMenu(restaurant));
    footer.append(note, button);
    content.append(title, meta, footer);
    card.append(art, content);
    list.append(card);
  }
}

async function openMenu(restaurant) {
  menuTitle.textContent = restaurant.name;
  menuItems.replaceChildren();
  menuEmpty.hidden = true;
  dialog.showModal();
  const loading = document.createElement('p');
  loading.className = 'menu-empty';
  loading.textContent = 'Loading menu…';
  menuItems.append(loading);
  try {
    const data = await requestJson('/api/restaurants/' + encodeURIComponent(restaurant.id) + '/menu');
    if (!dialog.open || menuTitle.textContent !== restaurant.name) return;
    menuItems.replaceChildren();
    const items = Array.isArray(data.items) ? data.items : [];
    menuEmpty.hidden = items.length > 0;
    for (const item of items) {
      const row = document.createElement('div');
      row.className = 'menu-item';
      const name = document.createElement('strong');
      name.textContent = item.name;
      const price = document.createElement('span');
      const numericPrice = Number(item.price);
      price.textContent = Number.isFinite(numericPrice)
        ? new Intl.NumberFormat(undefined, { style: 'currency', currency: 'INR' }).format(numericPrice)
        : item.price;
      row.append(name, price);
      menuItems.append(row);
    }
  } catch (error) {
    menuItems.replaceChildren();
    menuEmpty.hidden = false;
    showToast(error instanceof Error ? error.message : 'Could not load this menu.');
  }
}

async function loadCatalog() {
  list.hidden = false;
  empty.hidden = true;
  list.innerHTML = '<div class="loading-card"><span class="loader"></span><span>Finding local favourites…</span></div>';
  try {
    const [health, result] = await Promise.all([
      requestJson('/health'),
      requestJson('/api/restaurants?limit=100')
    ]);
    restaurants = Array.isArray(result.restaurants) ? result.restaurants : [];
    setServiceStatus(health.status === 'ok', health.status === 'ok' ? 'Kitchen is online' : 'Service unavailable');
    renderRestaurants();
  } catch (error) {
    restaurants = [];
    setServiceStatus(false, 'Could not reach the kitchen');
    list.hidden = true;
    empty.hidden = false;
    empty.querySelector('h3').textContent = 'Kitchen connection lost';
    empty.querySelector('p').textContent = 'Start the Tomato Live server, then try again.';
    showToast(error instanceof Error ? error.message : 'Could not load restaurants.');
  }
}

search.addEventListener('input', renderRestaurants);
document.querySelector('#reload-button').addEventListener('click', loadCatalog);
document.querySelector('#close-menu').addEventListener('click', () => dialog.close());
dialog.addEventListener('click', event => {
  if (event.target === dialog) dialog.close();
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && dialog.open) dialog.close();
});
loadCatalog();
