'use strict';

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const modal = $('#modal');
const sections = { inventario: 'Inventario', ventas: 'Ventas', movimientos: 'Movimientos', categorias: 'Categorías', excel: 'Importar Excel', configuracion: 'Configuración' };
const types = { entrada: 'Entrada', salida: 'Salida', ajuste: 'Ajuste', inicial: 'Stock inicial', devolucion: 'Devolución' };
const cols = { COP: 'Peso colombiano', USD: 'Dólar estadounidense', EUR: 'Euro', MXN: 'Peso mexicano', PEN: 'Sol peruano', CLP: 'Peso chileno', ARS: 'Peso argentino' };
const state = {
  data: { products: [], categories: [], movements: [], settings: { currency: 'COP', low: 5 }, addresses: [] },
  ready: false, loading: false, tick: 0, version: '',
  view: 'inventario', layout: readLocal('almacen-vista') || 'list', page: 1,
  history: null, historyQuery: '', historyType: '', historyLimit: 50
};
const pageLimit = 15;
let noticeTimer;
const scripts = new Map();

function readLocal(key, value) {
  try {
    if (value) localStorage.setItem(key, value);
    return localStorage.getItem(key);
  } catch { return null; }
}

function h(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}

function icon(name) {
  return '<i data-lucide="' + name + '" aria-hidden="true"></i>';
}

function icons() {
  window.lucide?.createIcons({ attrs: { 'aria-hidden': 'true' } });
}

function loadScript(src) {
  if (!scripts.has(src)) {
    scripts.set(src, new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = src;
      script.onload = resolve;
      script.onerror = () => {
        scripts.delete(src);
        reject(Error('No se pudo cargar el recurso. Verifica que el servidor esté abierto.'));
      };
      document.head.append(script);
    }));
  }
  return scripts.get(src);
}

function action(label, glyph, name, classes = '', attributes = '') {
  return '<button type="button" class="btn ' + classes + '" data-action="' + name + '" ' + attributes + '>' + icon(glyph) + (label ? ' ' + h(label) : '') + '</button>';
}

function iconButton(label, glyph, name, attributes = '') {
  return action('', glyph, name, 'icon', 'aria-label="' + h(label) + '" title="' + h(label) + '" ' + attributes);
}

function tell(message, bad = false) {
  const area = $('#notice');
  area.innerHTML = '<div class="toast' + (bad ? ' error' : '') + '">' + icon(bad ? 'circle-alert' : 'circle-check') + '<span>' + h(message) + '</span></div>';
  icons();
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { area.innerHTML = ''; }, 3400);
}

function connection(active) {
  $('#status-dot').className = 'status-dot ' + (active ? 'live' : 'off');
  $('#status-label').textContent = active ? (window.cloud.status()) : 'Sin conexión';
}

async function api(...args) { return window.cloud.api(...args); }

function requestKey() {
  const values = crypto.getRandomValues(new Uint32Array(4));
  return Array.from(values, value => value.toString(16).padStart(8, '0')).join('');
}

async function refresh(showErrors = false) {
  if (!window.cloud.ready()) return;
  const stamp = ++state.tick;
  try {
    const data = await api('estado');
    if (stamp !== state.tick) return;
    const version = JSON.stringify(data);
    state.ready = true;
    connection(true);
    if (version !== state.version) {
      if (data.movementCount !== state.data.movementCount) state.history = null;
      state.data = data;
      state.version = version;
      connection(true);
      if (!['excel', 'configuracion'].includes(state.view) || !$('#view-' + state.view).childElementCount) render();
      if (state.view === 'configuracion' && !$('#view-configuracion [name=low]')?.value) renderSettings();
    }
  } catch (error) {
    if (stamp !== state.tick) return;
    connection(false);
    if (!state.ready) render();
    if (showErrors) tell(error.message, true);
  }
}

async function mutation(route, method, payload, key = requestKey()) {
  const result = await api(route, method, { ...payload, requestId: key });
  await refresh();
  return result;
}

const numberFormat = new Intl.NumberFormat('es-CO');
function num(value) { return numberFormat.format(value || 0); }
function money(value) {
  return new Intl.NumberFormat('es-CO', {
    style: 'currency', currency: state.data.settings.currency || 'COP', currencyDisplay: 'narrowSymbol',
    maximumFractionDigits: value % 1 ? 2 : 0, minimumFractionDigits: 0
  }).format(value || 0);
}
function date(value) {
  return new Intl.DateTimeFormat('es-CO', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(value));
}
function normalize(value) {
  return String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('es').trim();
}
function matches(product, query) {
  return !query || normalize([product.name, product.sku, ...product.variants.map(v => v.name)].join(' ')).includes(query);
}
function productWith(id) { return state.data.products.find(product => product.id === id); }
function categoryWith(id) { return state.data.categories.find(category => category.id === id); }
function activeProducts() { return state.data.products.filter(product => !product.archived); }
function low(product) { return product.units > 0 && product.units <= state.data.settings.low; }

function heading(title, text, right = '') {
  return '<div class="page-heading"><div><h1>' + h(title) + '</h1><p>' + h(text) + '</p></div>' + right + '</div>';
}

function empty(title, description, glyph, buttons = '') {
  return '<div class="empty"><span class="empty-icon">' + icon(glyph) + '</span><h3>' + h(title) + '</h3><p>' + h(description) + '</p>' + (buttons ? '<div class="inline">' + buttons + '</div>' : '') + '</div>';
}

function thumb(product) {
  return '<span class="thumb">' + (product.photo ? '<img src="' + h(product.photo) + '" alt="" loading="lazy">' : icon('package')) + '</span>';
}

function stockBadge(product) {
  const kind = product.units === 0 ? 'out' : low(product) ? 'low' : 'good';
  const text = product.units === 0 ? 'Agotado' : num(product.units) + (product.units === 1 ? ' unidad' : ' unidades');
  return '<span class="badge stock ' + kind + '"' + (kind === 'low' ? ' title="Stock bajo"' : '') + '>' + text + '</span>';
}

function tag(product) {
  const category = categoryWith(product.category);
  if (!category) return '<span class="cell-note">Sin categoría</span>';
  const color = state.data.categories.indexOf(category) % 4;
  return '<span class="badge category cat-' + color + '">' + h(category.name) + '</span>';
}

function itemLink(product, task = 'detail', extra = '') {
  return '<button type="button" class="product-link" data-action="' + task + '" data-id="' + h(product.id) + '">' + thumb(product) + '<span><strong>' + h(product.name) + '</strong><small>' + h(product.sku || 'Sin código') + '</small></span>' + extra + '</button>';
}

function renderMetrics() {
  const products = activeProducts();
  const alertCount = products.filter(low).length;
  const units = products.reduce((sum, product) => sum + product.units, 0);
  const cost = products.reduce((sum, product) => sum + product.cost * product.units, 0);
  const tiles = [
    ['Productos activos', num(products.length), 'package', '', 'all'],
    ['Unidades en stock', num(units), 'layers-3', 'olive', ''],
    ['Stock bajo', num(alertCount), 'triangle-alert', 'yellow', 'low'],
    ['Valor a costo', money(cost), 'wallet', 'lavender', '']
  ];
  $('#metrics').innerHTML = tiles.map(([label, value, glyph, tone, filter]) => {
    const content = '<span class="metric-icon ' + tone + '">' + icon(glyph) + '</span><span class="metric-text"><small>' + h(label) + '</small><span class="metric-value' + (tone === 'lavender' ? ' money' : '') + '">' + h(value) + '</span></span>';
    return filter ? '<button type="button" class="metric" data-action="filter" data-filter="' + filter + '">' + content + '</button>' : '<div class="metric">' + content + '</div>';
  }).join('');
}

function renderInventory() {
  const filter = $('#category-filter');
  const selected = filter.value;
  filter.innerHTML = '<option value="">Todas las categorías</option>' + state.data.categories.map(category => '<option value="' + h(category.id) + '">' + h(category.name) + '</option>').join('');
  filter.value = categoryWith(selected) ? selected : '';
  renderMetrics();
  renderProducts();
}

function renderProducts() {
  const query = normalize($('#search').value);
  const category = $('#category-filter').value;
  const stock = $('#stock-filter').value;
  const products = state.data.products.filter(product => {
    if (product.archived !== (stock === 'archived')) return false;
    if (category && product.category !== category) return false;
    if (stock === 'low' && !low(product)) return false;
    if (stock === 'out' && product.units !== 0) return false;
    return matches(product, query);
  }).sort((a, b) => b.created.localeCompare(a.created));
  $('#product-count').textContent = num(products.length);
  for (const button of $$('[data-layout]')) button.setAttribute('aria-pressed', String(button.dataset.layout === state.layout));
  const pages = Math.max(1, Math.ceil(products.length / pageLimit));
  state.page = Math.min(state.page, pages);
  const start = (state.page - 1) * pageLimit;
  const current = products.slice(start, start + pageLimit);
  if (!current.length) {
    const filtered = query || category || stock;
    $('#products').innerHTML = !state.ready ? empty('Conectando con el inventario', 'Comprueba tu conexión.', 'wifi', action('Reintentar', 'refresh-cw', 'retry')) :
      filtered ? empty('Sin resultados', 'Cambia la búsqueda o los filtros para ver más productos.', 'search', action('Limpiar filtros', 'rotate-ccw', 'clear')) :
        empty('Agrega tu primer producto', 'Crea un producto o trae tu inventario desde Excel.', 'package-open', action('Nuevo producto', 'plus', 'new', 'primary') + '<a class="btn" href="#excel">' + icon('file-spreadsheet') + ' Importar Excel</a>');
    $('#product-footer').innerHTML = '';
  } else {
    $('#products').innerHTML = state.layout === 'grid' ? renderCards(current) : renderTable(current) + renderMobile(current);
    const end = Math.min(start + pageLimit, products.length);
    $('#product-footer').innerHTML = '<div class="inventory-footer"><span>Mostrando ' + num(start + 1) + '–' + num(end) + ' de ' + num(products.length) + '</span>' +
      (pages > 1 ? '<div class="pages">' + iconButton('Página anterior', 'chevron-left', 'page', 'data-offset="-1" ' + (state.page === 1 ? 'disabled' : '')) + '<span>' + state.page + ' / ' + pages + '</span>' + iconButton('Página siguiente', 'chevron-right', 'page', 'data-offset="1" ' + (state.page === pages ? 'disabled' : '')) + '</div>' : '') + '</div>';
  }
  icons();
}

function renderTable(products) {
  const rows = products.map(product => {
    const ref = 'data-id="' + h(product.id) + '"';
    const details = product.variants.length + (product.variants.length === 1 ? ' variante' : ' variantes');
    return '<tr><td>' + itemLink(product) + '</td><td>' + tag(product) + '</td><td>' + stockBadge(product) + '</td><td>' + h(details) + '</td><td class="price">' + h(money(product.price)) + '</td><td><div class="row-actions">' +
      (product.archived ? '' : iconButton('Registrar movimiento', 'arrow-left-right', 'move', ref)) +
      iconButton('Editar ' + product.name, 'pencil', 'edit', ref) + '</div></td></tr>';
  }).join('');
  return '<div class="table-wrap desktop-list"><table class="product-table"><thead><tr><th class="product-col" scope="col">Producto</th><th scope="col">Categoría</th><th scope="col">Stock</th><th scope="col">Variantes</th><th scope="col">Precio de venta</th><th scope="col">Acciones</th></tr></thead><tbody>' + rows + '</tbody></table></div>';
}

function renderMobile(products) {
  return '<div class="mobile-list">' + products.map(product => {
    const ref = 'data-id="' + h(product.id) + '"';
    return '<article class="mobile-item">' + itemLink(product) +
      (product.archived ? action('Ver', 'eye', 'detail', '', ref) : action('Movimiento', 'arrow-left-right', 'move', '', ref)) +
      '<div class="mobile-stock">' + stockBadge(product) + tag(product) + '<span class="price">' + h(money(product.price)) + '</span></div></article>';
  }).join('') + '</div>';
}

function renderCards(products) {
  return '<div class="card-grid">' + products.map(product => {
    const ref = 'data-id="' + h(product.id) + '"';
    return '<article class="product-card">' + itemLink(product) + '<div class="card-body">' + stockBadge(product) + tag(product) +
      '</div><div class="card-end"><span class="price">' + h(money(product.price)) + '</span>' +
      (product.archived ? iconButton('Ver producto', 'eye', 'detail', ref) : iconButton('Registrar movimiento', 'arrow-left-right', 'move', ref)) + '</div></article>';
  }).join('') + '</div>';
}

function render() {
  if (state.view === 'inventario') renderInventory();
  if (state.view === 'categorias') renderCategories();
  if (state.view === 'movimientos') renderHistory();
  if (state.view === 'ventas') window.almacenVentas?.render();
  if (state.view === 'configuracion') renderSettings();
  if (state.view === 'excel') window.inventoryExcel?.render();
  icons();
}

function route() {
  const hash = location.hash.slice(1);
  if (hash === 'main') return;
  const view = Object.hasOwn(sections, hash) ? hash : 'inventario';
  const changed = state.view !== view;
  if (changed && modal.open) modal.close();
  state.view = view;
  for (const el of $$('.screen')) el.hidden = el.id !== 'view-' + view;
  for (const link of $$('a[data-view]')) {
    if (link.dataset.view === view) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  $('#breadcrumb').textContent = sections[view];
  document.title = sections[view] + ' · Almacén';
  render();
  if (changed) {
    window.scrollTo(0, 0);
    if (state.ready) refresh();
  }
}

function showModal(title, description, content, footer = '', onSubmit) {
  modal.innerHTML = '<div class="modal-head"><div><h2 id="modal-title">' + h(title) + '</h2>' +
    (description ? '<p>' + h(description) + '</p>' : '') + '</div>' + iconButton('Cerrar', 'x', 'close') + '</div>' +
    '<form class="modal-form"><div class="modal-body"><div class="form-error" role="alert" hidden></div>' + content + '</div>' +
    (footer ? '<div class="modal-foot">' + footer + '</div>' : '') + '</form>';
  if (!modal.open) modal.showModal();
  const form = $('.modal-form', modal);
  const errorBox = $('.form-error', modal);
  const currentModal = modal.firstChild;
  let submission = null;
  let submitting = false;
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!onSubmit || submitting) return;
    errorBox.hidden = true;
    if (!submission) submission = requestKey();
    const buttons = $$('button[type=submit]', form);
    buttons.forEach(button => { button.disabled = true; });
    submitting = true;
    try {
      await onSubmit(form, submission, () => modal.firstChild === currentModal && modal.open);
    } catch (error) {
      if (modal.firstChild === currentModal) {
        errorBox.textContent = error.message;
        errorBox.hidden = false;
        $('.modal-body', modal).scrollTop = 0;
      } else tell(error.message, true);
    } finally {
      submitting = false;
      buttons.forEach(button => { button.disabled = false; });
    }
  });
  form.addEventListener('input', () => { if (!submitting) submission = null; });
  $('.modal-body', modal).scrollTop = 0;
  icons();
  $('.modal-head button', modal)?.focus({ preventScroll: true });
  return form;
}

function submit(label, glyph = 'check', extra = '') {
  return '<button type="submit" class="btn primary" ' + extra + '>' + icon(glyph) + ' ' + h(label) + '</button>';
}

function cancel(label = 'Cancelar') { return action(label, 'x', 'close'); }

function field(label, name, value, options = {}) {
  const { type = 'text', required = false, min, max, step, placeholder = '', inputmode, note = '' } = options;
  const attrs = ' name="' + h(name) + '" ' + (required ? 'required ' : '') + (min != null ? 'min="' + min + '" ' : '') +
    (max != null ? (type === 'number' ? 'max=' : 'maxlength=') + '"' + max + '" ' : '') +
    (step ? 'step="' + step + '" ' : '') + (inputmode ? 'inputmode="' + inputmode + '" ' : '') + 'placeholder="' + h(placeholder) + '"';
  const control = type === 'textarea' ? '<textarea' + attrs + '>' + h(value) + '</textarea>' :
    '<input type="' + type + '" value="' + h(value) + '"' + attrs + '>';
  return '<label class="field"><span>' + h(label) + '</span>' + control + (note ? '<small>' + h(note) + '</small>' : '') + '</label>';
}

function runCategory(id = '', returnTo) {
  const current = categoryWith(id);
  const content = field('Nombre de la categoría', 'name', current?.name, { required: true, max: 60, placeholder: 'Ej. Camisetas' });
  showModal(current ? 'Editar categoría' : 'Nueva categoría', '', content, cancel() + submit('Guardar categoría'), async (form, key, active) => {
    const name = form.elements.name.value.trim();
    const result = await mutation('categorias' + (current ? '/' + id : ''), current ? 'PUT' : 'POST', { name }, key);
    if (active()) modal.close();
    if (activeProducts().length && state.view === 'inventario') renderInventory();
    tell(current ? 'Categoría actualizada.' : 'Categoría creada.');
    if (returnTo) returnTo(result.id);
  });
}

function renderCategories() {
  const content = state.data.categories.map(category => {
    const total = activeProducts().filter(product => product.category === category.id).length;
    const ref = 'data-id="' + h(category.id) + '"';
    return '<div class="entry"><div><strong>' + h(category.name) + '</strong><small>' + num(total) + (total === 1 ? ' producto activo' : ' productos activos') + '</small></div><div class="inline">' +
      iconButton('Ver productos de ' + category.name, 'layout-grid', 'category-filter', ref) +
      iconButton('Editar ' + category.name, 'pencil', 'category-edit', ref) +
      iconButton('Eliminar ' + category.name, 'trash-2', 'category-remove', ref) + '</div></div>';
  }).join('');
  $('#view-categorias').innerHTML = heading('Categorías', 'Organiza los productos por líneas o familias.', action('Nueva categoría', 'plus', 'category-new', 'primary')) +
    '<div class="panel section-panel"><h2>Categorías del inventario</h2>' +
    (content || empty('Aún no hay categorías', 'Crea una categoría o impórtala desde el Excel.', 'tags', action('Nueva categoría', 'plus', 'category-new', 'primary'))) + '</div>';
  icons();
}

function removeCategory(id) {
  const category = categoryWith(id);
  if (!category) return;
  showModal('Eliminar categoría', '', '<p>Se eliminará «' + h(category.name) + '» si está vacía.</p>', cancel() + submit('Eliminar categoría', 'trash-2'), async (form, key, active) => {
    await mutation('categorias/' + id, 'DELETE', {}, key);
    if (active()) modal.close();
    tell('Categoría eliminada.');
  });
}

function renderHistory() {
  const section = $('#view-movimientos');
  if (!section.childElementCount) {
    section.innerHTML = heading('Movimientos', 'Consulta las entradas, salidas y correcciones de stock.', action('Registrar', 'arrow-left-right', 'quick', 'primary')) +
      '<div class="panel section-panel"><div class="filters history-filters"><label class="search">' + icon('search') + '<input id="history-query" type="search" aria-label="Buscar movimientos" placeholder="Buscar producto o talla…"></label>' +
      '<label class="select-control">' + icon('sliders-horizontal') + '<select id="history-type" aria-label="Tipo de movimiento"><option value="">Todos los tipos</option>' + Object.entries(types).map(([key, value]) => '<option value="' + key + '">' + h(value) + '</option>').join('') + '</select>' + icon('chevron-down') + '</label></div><div id="history-result"></div></div>';
    $('#history-query').value = state.historyQuery;
    $('#history-type').value = state.historyType;
  }
  const query = normalize(state.historyQuery);
  const results = (state.history || state.data.movements).filter(move => (!state.historyType || state.historyType === move.type) &&
    normalize([move.product, move.variant, move.size, move.note].join(' ')).includes(query));
  const shown = results.slice(0, state.historyLimit);
  const markup = shown.map(move => ({
    time: h(date(move.at)),
    product: '<strong>' + h(move.product) + '</strong>',
    variant: h(move.variant + ' · ' + move.size),
    kind: h(types[move.type] || move.type),
    delta: '<strong class="delta ' + (move.delta > 0 ? 'pos' : 'neg') + '">' + (move.delta > 0 ? '+' : '') + num(move.delta) + '</strong>',
    note: h(move.note || '—')
  }));
  const table = '<div class="table-wrap history-table-wrap"><table class="history-table"><thead><tr><th>Fecha</th><th>Producto</th><th>Variante y talla</th><th>Tipo</th><th>Unidades</th><th>Nota</th></tr></thead><tbody>' +
    markup.map(row => '<tr>' + Object.values(row).map(cell => '<td>' + cell + '</td>').join('') + '</tr>').join('') + '</tbody></table></div>';
  const mobile = '<div class="history-mobile">' + markup.map(row => '<article class="history-item">' + row.product + row.delta + '<small>' + row.variant + '</small><small>' + row.kind +
    '</small><p>' + row.time + (row.note === '—' ? '' : ' · ' + row.note) + '</p></article>').join('') + '</div>';
  $('#history-result').innerHTML = (results.length ? table + mobile : empty('No hay movimientos', 'Cuando registres cambios de stock aparecerán aquí.', 'arrow-left-right')) +
    '<div class="inline">' + (results.length > shown.length ? action('Ver más', 'chevrons-down', 'history-more') : '') +
    (!state.history && state.data.movementCount > state.data.movements.length ? action('Cargar historial completo', 'history', 'history-all') : '') + '</div>';
  icons();
}

function renderSettings() {
  const settings = state.data.settings;
  $('#view-configuracion').innerHTML = heading('Configuración', 'Ajusta la moneda, las alertas y las copias de tus datos.') +
    '<div class="panel section-panel"><form id="settings-form" class="stack"><h2>Preferencias del inventario</h2><div class="form-grid">' +
    '<label class="field"><span>Moneda</span><select name="currency" required>' + Object.entries(cols).map(([code, label]) => '<option value="' + code + '"' +
      (code === settings.currency ? ' selected' : '') + '>' + h(label) + ' (' + code + ')</option>').join('') + '</select></label>' +
    field('Aviso de stock bajo', 'low', settings.low, { type: 'number', min: 0, max: 99999, required: true, inputmode: 'numeric', note: 'Marca productos con esta cantidad de unidades o menos.' }) +
    '</div><div class="inline">' + submit('Guardar preferencias') + '</div></form></div>' +
    '<div class="panel section-panel"><h2>Datos y conexión</h2><p>Descarga una copia con el inventario, las ventas, los movimientos y las fotos.</p><div class="inline" style="margin-top:10px"><a class="btn" href="#" data-action="backup">' +
    icon('archive') + ' Descargar respaldo</a>' + action('Exportar Excel', 'file-spreadsheet', 'export') + action('Conectar celular', 'smartphone', 'connect') + action('Cerrar sesión','log-out','logout') + '</div></div>';
  icons();
}

function editor(id) {
  const existing = productWith(id);
  if (id && !existing) return tell('No se encuentra el producto.', true);
  const product = existing || { variants: [{ name: 'Estándar', sizes: [{ label: 'Única', qty: 0 }] }], extra: [] };
  let pendingPhoto = '';
  let removePhoto = false;
  let photoTask = Promise.resolve();
  let photoVersion = 0;
  const numerical = { type: 'number', min: 0, step: '0.01', max: 999999999999, inputmode: 'decimal', placeholder: '0' };
  const content = '<div class="stack"><div class="form-grid">' +
    field('Nombre del producto', 'name', product.name, { required: true, max: 120, placeholder: 'Ej. Camiseta Oversize' }) +
    field('Código / SKU', 'sku', product.sku, { max: 100, placeholder: 'Ej. CAM-001' }) +
    '<label class="field"><span>Categoría</span><select name="category" id="editor-category"></select></label>' +
    '<div class="field"><span>&nbsp;</span>' + action('Crear categoría', 'plus', 'expand-category') + '</div></div>' +
    '<div class="inline" id="inline-category" hidden>' + field('Nombre de la nueva categoría', 'inlineCategory', '', { max: 60 }) +
    action('Crear', 'check', 'create-inline-category', 'primary') + '</div><div class="form-grid">' +
    field('Costo unitario', 'cost', product.cost, numerical) + field('Precio de venta', 'price', product.price, numerical) + '</div>' +
    '<div class="photo-editor"><div id="editor-photo">' + thumb(product) + '</div><label class="field"><span>Foto promocional</span><input name="photoFile" type="file" accept="image/*"><small id="photo-help">Elige una foto o tómala con el celular.</small></label>' +
    iconButton('Quitar foto', 'trash-2', 'remove-photo', 'id="remove-photo" ' + (product.photo ? '' : 'hidden')) + '</div>' +
    '<hr class="form-divider"><section><div class="section-title"><h3>Variantes y tallas</h3>' + action('Variante', 'plus', 'variant-add') +
    '</div><div id="variants" class="variants">' + product.variants.map(variantCard).join('') + '</div><div class="move-total" style="margin-top:8px" id="editor-total"></div></section>' +
    field('Notas del producto', 'notes', product.notes, { type: 'textarea', max: 3000, placeholder: 'Proveedor, ubicación o detalles del producto' }) +
    '<details class="extra-details"' + (product.extra.length ? ' open' : '') + '><summary>Entradas anteriores y otros campos</summary><div class="stack">' +
    field('Unidades ingresadas antes de usar Almacén', 'historicalIn', product.historicalIn, { type: 'number', max: 999999999, min: 0, inputmode: 'numeric', note: 'Si lo dejas vacío, el stock inicial se toma como punto de partida.' }) +
    '<div id="extras" class="stack">' + product.extra.map(extraRow).join('') + '</div><div>' + action('Campo personalizado', 'plus', 'extra-add') + '</div></div></details></div>';
  const form = showModal(existing ? 'Editar producto' : 'Nuevo producto', 'Los cambios se sincronizan con la tienda.', content, cancel() + submit('Guardar producto'), async (form, key, active) => {
    await photoTask;
    if (!active()) return;
    if (form.elements.photoFile.files[0] && !pendingPhoto) throw Error('Cambia o quita la foto antes de guardar.');
    const data = Object.fromEntries(new FormData(form));
    const variants = $$('.variant-card', form).map(card => ({
      id: card.dataset.variantId, name: $('.variant-name', card).value.trim(),
      sizes: $$('.size-row', card).map(row => ({
        id: row.dataset.sizeId, label: $('.size-name', row).value.trim(), qty: Number($('.size-qty', row).value || 0)
      }))
    }));
    const extra = $$('.extra-row', form).map(row => ({ label: $('.extra-label', row).value, value: $('.extra-value', row).value }));
    await mutation('productos' + (id ? '/' + id : ''), id ? 'PUT' : 'POST', {
      name: data.name, sku: data.sku, category: data.category, cost: data.cost, price: data.price, historicalIn: data.historicalIn,
      notes: data.notes, variants, extra, photo: pendingPhoto, removePhoto, rev: product.rev
    }, key);
    if (active()) {
      state.page = 1;
      if (id) detail(id);
      else modal.close();
      if (state.view === 'inventario') renderInventory();
    }
    tell(existing ? 'Producto actualizado.' : 'Producto agregado.');
  });
  const categorySelect = $('#editor-category', form);
  const setCategories = value => {
    categorySelect.innerHTML = '<option value="">Sin categoría</option>' + state.data.categories.map(item => '<option value="' + h(item.id) + '">' + h(item.name) + '</option>').join('');
    categorySelect.value = value || '';
  };
  setCategories(product.category);
  editorTotal(form);
  form.addEventListener('input', event => {
    if (event.target.matches('.size-qty')) editorTotal(form);
  });
  form.elements.photoFile.addEventListener('change', () => {
    const file = form.elements.photoFile.files[0];
    if (!file) return;
    const version = ++photoVersion;
    $('#photo-help', form).textContent = 'Preparando foto…';
    pendingPhoto = '';
    photoTask = compressPhoto(file).then(data => {
      if (photoVersion !== version) return;
      pendingPhoto = data;
      removePhoto = false;
      $('#editor-photo', form).innerHTML = thumb({ photo: data });
      $('#photo-help', form).textContent = 'Foto lista para guardar.';
      $('#remove-photo', form).hidden = false;
    }).catch(error => {
      if (photoVersion !== version) return;
      $('#photo-help', form).textContent = error.message;
      $('#remove-photo', form).hidden = false;
    });
  });
  form.addEventListener('click', async event => {
    const control = event.target.closest('button[data-action]');
    if (!control) return;
    const task = control.dataset.action;
    const card = control.closest('.variant-card');
    if (task === 'variant-add') {
      $('#variants', form).insertAdjacentHTML('beforeend', variantCard({ name: '', sizes: [{ label: 'Única', qty: 0 }] }));
      $$('.variant-name', form).at(-1).focus();
    }
    if (task === 'variant-remove') {
      if ($$('.variant-card', form).length < 2) return tell('Deja al menos una variante.', true);
      card.remove();
    }
    if (task === 'size-add') {
      $('.size-list', card).insertAdjacentHTML('beforeend', sizeRow({ label: '', qty: 0 }));
      $$('.size-name', card).at(-1).focus();
    }
    if (task === 'size-preset') {
      const list = $('.size-list', card);
      if ($$('.size-name', list).length === 1 && $('.size-name', list).value === 'Única' && Number($('.size-qty', list).value) === 0) list.innerHTML = '';
      const existing = new Set($$('.size-name', list).map(input => normalize(input.value)));
      const labels = ['XS', 'S', 'M', 'L', 'XL', 'XXL'].filter(label => !existing.has(normalize(label)));
      list.insertAdjacentHTML('beforeend', labels.map(label => sizeRow({ label, qty: 0 })).join(''));
    }
    if (task === 'size-remove') {
      if ($$('.size-row', card).length < 2) return tell('Deja al menos una talla.', true);
      control.closest('.size-row').remove();
    }
    if (task === 'extra-add') {
      $('#extras', form).insertAdjacentHTML('beforeend', extraRow({}));
      $$('.extra-label', form).at(-1).focus();
    }
    if (task === 'extra-remove') control.closest('.extra-row').remove();
    if (task === 'remove-photo') {
      photoVersion++;
      photoTask = Promise.resolve();
      pendingPhoto = '';
      removePhoto = true;
      form.elements.photoFile.value = '';
      $('#editor-photo', form).innerHTML = thumb({});
      $('#photo-help', form).textContent = 'Elige una foto o tómala con el celular.';
      control.hidden = true;
    }
    if (task === 'expand-category') {
      $('#inline-category', form).hidden = !$('#inline-category', form).hidden;
      if (!$('#inline-category', form).hidden) form.elements.inlineCategory.focus();
    }
    if (task === 'create-inline-category') {
      const name = form.elements.inlineCategory.value.trim();
      if (!name) return tell('Escribe un nombre para la categoría.', true);
      control.disabled = true;
      try {
        const result = await mutation('categorias', 'POST', { name });
        setCategories(result.id);
        $('#inline-category', form).hidden = true;
        form.elements.inlineCategory.value = '';
        tell('Categoría creada.');
      } catch (error) { tell(error.message, true); }
      finally { control.disabled = false; }
    }
    if (['variant-add', 'variant-remove', 'size-add', 'size-remove', 'size-preset', 'extra-add', 'extra-remove', 'remove-photo', 'create-inline-category'].includes(task)) {
      form.dispatchEvent(new Event('input', { bubbles: true }));
      editorTotal(form);
      icons();
    }
  });
}

function sizeRow(row) {
  return '<div class="size-row" data-size-id="' + h(row.id) + '"><label class="field"><span>Talla</span><input class="size-name" value="' + h(row.label) +
    '" maxlength="50" required placeholder="Ej. M"></label><label class="field"><span>Stock</span><input class="size-qty" type="number" min="0" max="9999999" inputmode="numeric" value="' + h(row.qty) +
    '"></label>' + iconButton('Quitar talla', 'x', 'size-remove') + '</div>';
}

function variantCard(variant) {
  return '<div class="variant-card" data-variant-id="' + h(variant.id) + '"><div class="variant-head"><label class="field"><span>Nombre de la variante</span><input class="variant-name" value="' +
    h(variant.name) + '" maxlength="100" required placeholder="Ej. Negro o cuello redondo"></label>' + iconButton('Quitar variante', 'trash-2', 'variant-remove') +
    '</div><div class="size-list stack">' + variant.sizes.map(sizeRow).join('') + '</div><div class="inline">' +
    action('Talla', 'plus', 'size-add') + action('XS–XXL', 'list-plus', 'size-preset') + '</div></div>';
}

function extraRow(row) {
  return '<div class="extra-row"><label class="field"><span>Campo</span><input class="extra-label" maxlength="120" value="' + h(row.label) +
    '"></label><label class="field"><span>Valor</span><input class="extra-value" maxlength="2000" value="' + h(row.value) +
    '"></label>' + iconButton('Quitar campo', 'x', 'extra-remove') + '</div>';
}

function editorTotal(form) {
  const total = $$('.size-qty', form).reduce((sum, input) => sum + (Number(input.value) || 0), 0);
  $('#editor-total', form).textContent = 'Stock total del producto: ' + num(total);
}

async function compressPhoto(file) {
  if (file.size > 40 * 1024 * 1024) throw Error('La foto pesa más de 40 MB. Selecciona una más pequeña.');
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const ratio = Math.min(1, 1600 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.naturalWidth * ratio));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * ratio));
    const context = canvas.getContext('2d', { alpha: false });
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.86);
  } catch { throw Error('No se pudo abrir esta foto. Prueba con una foto JPG, PNG o WebP.'); }
  finally { URL.revokeObjectURL(url); }
}

function detail(id) {
  const product = productWith(id);
  if (!product) return;
  const ref = 'data-id="' + h(id) + '"';
  const stats = [
    ['Stock total', num(product.units)], ['Entradas acumuladas', num(product.received)],
    ['Costo unitario', money(product.cost)], ['Precio de venta', money(product.price)]
  ];
  const content = '<div class="stack"><div class="detail-top">' + (product.photo ? '<a href="' + h(product.photo) + '" target="_blank" rel="noopener" aria-label="Abrir foto promocional">' + thumb(product) + '</a>' : thumb(product)) +
    '<div class="stack"><div class="inline">' + stockBadge(product) + tag(product) + (product.archived ? '<span class="badge out">Archivado</span>' : '') + '</div>' +
    '<div class="inline">' + (product.archived ? '' : action('Registrar movimiento', 'arrow-left-right', 'move', 'primary', ref)) + action('Editar', 'pencil', 'edit', '', ref) + '</div></div></div>' +
    '<div class="detail-stats">' + stats.map(([key, value]) => '<div>' + h(key) + '<strong>' + h(value) + '</strong></div>').join('') + '</div>' +
    '<h3>Stock por variante y talla</h3><div class="variants">' + product.variants.map(variant => '<div class="variant-card"><strong>' + h(variant.name) +
    '</strong><div class="size-chips">' + variant.sizes.map(size => '<span>' + h(size.label) + ' <b>' + num(size.qty) + '</b></span>').join('') + '</div></div>').join('') + '</div>' +
    (product.notes ? '<div><h3>Notas</h3><p class="notes">' + h(product.notes) + '</p></div>' : '') +
    product.extra.map(item => '<div><strong>' + h(item.label) + '</strong><p class="notes">' + h(item.value) + '</p></div>').join('') +
    '<div class="inline">' + action(product.archived ? 'Restaurar producto' : 'Archivar producto', product.archived ? 'archive-restore' : 'archive', 'archive', 'text', ref) + '</div></div>';
  showModal(product.name, product.sku || 'Sin código / SKU', content, cancel('Cerrar'));
}

function archive(id) {
  const product = productWith(id);
  if (!product) return;
  const title = product.archived ? 'Restaurar producto' : 'Archivar producto';
  const message = product.archived ? 'El producto volverá a la lista de activos.' : 'El producto aparecerá en el filtro «Archivados». Su historial y sus fotos se conservarán.';
  showModal(title, product.name, '<p>' + h(message) + '</p>', cancel() + submit(title, 'archive'), async (form, key, active) => {
    await mutation('productos/' + id + '/archivo', 'POST', { archived: !product.archived }, key);
    if (active()) modal.close();
    tell(product.archived ? 'Producto restaurado.' : 'Producto archivado.');
  });
}

function quick() {
  if (!activeProducts().length) {
    showModal('Registrar movimiento', '', empty('Aún no hay productos', 'Crea un producto para registrar entradas y salidas.', 'package-open', action('Nuevo producto', 'plus', 'new', 'primary')), cancel('Cerrar'));
    return;
  }
  const form = showModal('Registrar movimiento', 'Selecciona el producto para registrar unidades por talla.',
    '<div class="stack"><label class="search">' + icon('search') + '<input type="search" name="query" aria-label="Buscar producto" placeholder="Nombre, código o variante…"></label><div class="quick-results"></div></div>', cancel());
  function results() {
    const query = normalize(form.elements.query.value);
    const items = activeProducts().filter(product => matches(product, query)).sort((a, b) => a.name.localeCompare(b.name, 'es')).slice(0, 20);
    $('.quick-results', form).innerHTML = items.map(product => itemLink(product, 'move', icon('chevron-right'))).join('') ||
      empty('No hay coincidencias', 'Prueba otro nombre o código.', 'search');
    icons();
  }
  form.elements.query.addEventListener('input', results);
  results();
}

function move(id) {
  const product = productWith(id);
  if (!product || product.archived) return tell('Selecciona un producto activo.', true);
  let type = 'entrada';
  let variant = product.variants[0];
  const content = '<div class="stack"><div class="inline" id="move-types" aria-label="Tipo de movimiento">' +
    ['entrada', 'salida', 'ajuste'].map(kind => '<button type="button" class="pill-btn" data-move-type="' + kind + '" aria-pressed="' + (type === kind) + '">' + h(types[kind]) + '</button>').join('') +
    '</div><label class="field"><span>Variante</span><select name="variant">' + product.variants.map(item => '<option value="' + h(item.id) + '">' + h(item.name) + '</option>').join('') +
    '</select></label><div id="move-lines"></div><div id="move-total" class="move-total" aria-live="polite"></div>' +
    field('Nota (opcional)', 'note', '', { max: 300, placeholder: 'Ej. Pedido recibido o conteo físico' }) + '</div>';
  const form = showModal('Registrar movimiento', product.name, content, cancel() + submit('Guardar movimiento'), async (form, key, active) => {
    const rows = $$('.move-qty', form).filter(input => input.value !== '').map(input => ({ id: input.dataset.size, qty: Number(input.value) }));
    await mutation('productos/' + id + '/movimiento', 'POST', { type, variantId: variant.id, rows, rev: product.rev, note: form.elements.note.value }, key);
    if (active()) modal.close();
    tell('Movimiento registrado. Stock actualizado.');
  });
  function showRows() {
    $('#move-lines', form).innerHTML = variant.sizes.map(size => '<div class="move-row"><div><strong>' + h(size.label) +
      '</strong><small>En stock: ' + num(size.qty) + '</small></div><div class="stepper">' + iconButton('Restar una unidad en ' + size.label, 'minus', 'step', 'data-step="-1"') +
      '<input class="move-qty" type="number" inputmode="numeric" min="0" max="9999999" step="1" data-size="' + h(size.id) + '" aria-label="' +
      h((type === 'ajuste' ? 'Stock final de ' : 'Unidades para ') + size.label) + '" placeholder="' + (type === 'ajuste' ? num(size.qty) : '0') + '">' +
      iconButton('Sumar una unidad en ' + size.label, 'plus', 'step', 'data-step="1"') + '</div></div>').join('');
    totals();
    icons();
  }
  function totals() {
    const qtys = $$('.move-qty', form);
    const delta = qtys.reduce((sum, input) => {
      if (input.value === '') return sum;
      const current = variant.sizes.find(size => size.id === input.dataset.size).qty;
      const value = Number(input.value);
      return sum + (type === 'ajuste' ? value - current : type === 'salida' ? -value : value);
    }, 0);
    $('#move-total', form).textContent = 'Cambio de stock: ' + (delta > 0 ? '+' : '') + num(delta) + ' · Total previsto: ' + num(product.units + delta);
  }
  form.elements.variant.addEventListener('change', () => {
    variant = product.variants.find(item => item.id === form.elements.variant.value);
    showRows();
  });
  form.addEventListener('click', event => {
    const control = event.target.closest('button');
    if (!control) return;
    if (control.dataset.moveType && type !== control.dataset.moveType) {
      type = control.dataset.moveType;
      $$('[data-move-type]', form).forEach(button => button.setAttribute('aria-pressed', String(button === control)));
      showRows();
      form.dispatchEvent(new Event('input', { bubbles: true }));
    }
    if (control.dataset.step) {
      const input = $('.move-qty', control.closest('.stepper'));
      const fallback = type === 'ajuste' ? variant.sizes.find(size => size.id === input.dataset.size).qty : 0;
      const value = input.value === '' ? fallback : Number(input.value);
      input.value = Math.max(0, Math.min(9999999, value + Number(control.dataset.step)));
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
  });
  form.addEventListener('input', totals);
  showRows();
}

function connect() {
  const links = state.data.addresses || [];
  const shown = links;
  const content = state.data.demo ?
    '<div class="stack"><div class="notice-box">Esta vista usa datos de demostración. El código QR aparecerá cuando abras Almacén en el computador del local.</div>' +
    (state.data.download ? '<a class="btn primary" href="./descargar/Almacen-Windows.zip" download>' + icon('download') + ' Descargar Almacén para Windows</a>' : '') + '</div>' :
    !shown.length ? '<div class="notice-box">Conecta el computador al Wi-Fi del local y vuelve a abrir esta ventana. Las direcciones del equipo aparecerán aquí.</div>' :
      '<div class="stack"><p>Escanea el código y entra con tu correo y clave.</p><label class="field" ' +
      (shown.length === 1 ? 'hidden' : '') + '><span>Dirección de red</span><select name="network">' + shown.map(url => '<option value="' + h(url) + '">' + h(url) + '</option>').join('') +
      '</select></label><div class="qr-area" id="qr-area"></div><div class="link-line"><label class="field"><span>Dirección del inventario</span><input readonly name="address"></label>' +
      iconButton('Copiar dirección', 'copy', 'copy-address') + '</div></div>';
  const form = showModal('Conectar celular', 'Abre la web e inicia sesión en el celular', content, cancel('Cerrar'));
  if (shown.length) {
    const update = async () => {
      const address = form.elements.network.value;
      form.elements.address.value = address;
      try {
        await loadScript('./vendor/qr.min.js');
        const qr = window.qrcode(0, 'M');
        qr.addData(address);
        qr.make();
        $('#qr-area', form).innerHTML = qr.createImgTag(5, 16, 'Código QR para abrir Almacén');
      } catch { $('#qr-area', form).textContent = 'Abre la dirección indicada en el navegador.'; }
    };
    form.elements.network.addEventListener('change', update);
    update();
  }
}

function more() {
  showModal('Más opciones', '', '<div class="stack"><a class="btn wide" href="#movimientos" data-action="close">' + icon('arrow-left-right') + ' Movimientos</a><a class="btn wide" href="#excel" data-action="close">' + icon('file-spreadsheet') + ' Importar Excel</a>' +
    '<a class="btn wide" href="#configuracion" data-action="close">' + icon('settings-2') + ' Configuración</a>' +
    action('Conectar celular', 'smartphone', 'connect', 'wide') + action('Exportar Excel', 'download', 'export', 'wide') + '</div>', cancel('Cerrar'));
}

document.addEventListener('click', async event => {
  const viewButton = event.target.closest('[data-layout]');
  if (viewButton) {
    state.layout = viewButton.dataset.layout;
    readLocal('almacen-vista', state.layout);
    renderProducts();
    return;
  }
  const button = event.target.closest('[data-action]');
  if (!button) return;
  const { id, action: task } = button.dataset;
  try {
    switch (task) {
      case 'backup': event.preventDefault(); await window.cloud.backup(); break;
      case 'logout': await window.cloud.logout(); break;
      case 'close': modal.close(); break;
      case 'new': editor(); break;
      case 'quick': quick(); break;
      case 'move': move(id); break;
      case 'detail': detail(id); break;
      case 'edit': editor(id); break;
      case 'archive': archive(id); break;
      case 'category-new': runCategory(); break;
      case 'category-edit': runCategory(id); break;
      case 'category-remove': removeCategory(id); break;
      case 'category-filter':
        location.hash = 'inventario';
        route();
        $('#category-filter').value = id;
        $('#stock-filter').value = '';
        $('#search').value = '';
        state.page = 1;
        renderProducts();
        break;
      case 'filter':
        $('#stock-filter').value = button.dataset.filter === 'all' ? '' : button.dataset.filter;
        $('#category-filter').value = '';
        $('#search').value = '';
        state.page = 1;
        renderProducts();
        $('.inventory-panel').scrollIntoView({ block: 'nearest' });
        break;
      case 'page':
        state.page += Number(button.dataset.offset);
        renderProducts();
        $('.inventory-panel').scrollIntoView({ block: 'nearest' });
        break;
      case 'clear':
        $('#search').value = '';
        $('#category-filter').value = '';
        $('#stock-filter').value = '';
        state.page = 1;
        renderProducts();
        break;
      case 'connect': connect(); break;
      case 'more': more(); break;
      case 'retry': refresh(true); break;
      case 'export':
        button.disabled = true;
        try { await window.inventoryExcel.export(); }
        finally { button.disabled = false; }
        break;
      case 'copy-address': {
        const input = $('input[name=address]', modal);
        try {
          if (navigator.clipboard && window.isSecureContext) await navigator.clipboard.writeText(input.value);
          else {
            input.focus();
            input.select();
            if (!document.execCommand('copy')) throw Error();
          }
          tell('Dirección copiada.');
        } catch {
          input.focus();
          input.select();
          tell('Mantén presionada la dirección para copiarla.');
        }
        break;
      }
      case 'history-more':
        state.historyLimit += 50;
        renderHistory();
        break;
      case 'history-all':
        button.disabled = true;
        try {
          state.history = await api('historial');
          renderHistory();
        } finally { button.disabled = false; }
        break;
    }
  } catch (error) { tell(error.message, true); }
});

document.addEventListener('input', event => {
  const id = event.target.id;
  if (['search', 'category-filter', 'stock-filter'].includes(id)) {
    state.page = 1;
    renderProducts();
  }
  if (id === 'history-query' || id === 'history-type') {
    state.historyQuery = $('#history-query').value;
    state.historyType = $('#history-type').value;
    state.historyLimit = 50;
    renderHistory();
  }
});

document.addEventListener('submit', async event => {
  const form = event.target;
  if (form.id !== 'settings-form') return;
  event.preventDefault();
  const button = $('button[type=submit]', form);
  button.disabled = true;
  try {
    await mutation('configuracion', 'PUT', Object.fromEntries(new FormData(form)));
    renderSettings();
    tell('Preferencias guardadas.');
  } catch (error) { tell(error.message, true); }
  finally { button.disabled = false; }
});

document.addEventListener('keydown', event => {
  if (modal.open || event.ctrlKey || event.altKey || event.metaKey || event.target.matches('input, textarea, select, [contenteditable=true]')) return;
  if (event.key === '/' && state.view === 'inventario') {
    event.preventDefault();
    $('#search').focus();
  }
});

window.addEventListener('hashchange', route);
window.addEventListener('focus', () => { refresh(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
setInterval(() => { if (!document.hidden) refresh(); }, 12000);
window.inventory = { refresh, $, $$, icon, icons, h, tell, api, mutation, heading, empty, action, field, normalize, num, money, date, requestKey, loadScript, state, route, modal, showModal, submit, cancel, productWith, thumb, tag };
route();
refresh();
