'use strict';

(() => {
  const {
    $, $$, api, date, empty, field, h, heading, icon, icons, modal,
    mutation, normalize, num, productWith, requestKey, showModal, cancel, state, submit, tag, tell, thumb
  } = window.inventory;
  const methods = {
    efectivo: ['Efectivo', 'banknote'],
    transferencia: ['Transferencia', 'smartphone'],
    tarjeta: ['Tarjeta', 'credit-card'],
    otro: ['Otro', 'wallet']
  };
  const draftKey = 'almacen-venta-en-curso';
  const saved = loadDraft();
  const sale = {
    lines: new Map((saved.lines || []).map(line => [line.key, line])),
    method: saved.method || 'efectivo', tendered: saved.tendered || '', note: saved.note || '', requestId: saved.requestId || null,
    currency: saved.currency || '', mode: 'new', query: '', category: '', limit: 24, historyLimit: 30,
    historyQuery: '', historyFilter: '', archive: null, archiveVersion: '', currentVersion: '', busy: false
  };
  const panel = $('#view-ventas');

  function loadDraft() {
    try {
      const json = JSON.parse(sessionStorage.getItem(draftKey) || '{}');
      return Array.isArray(json.lines) ? json : {};
    } catch { return {}; }
  }

  function storeDraft(change = true) {
    if (change) sale.requestId = null;
    try {
      sessionStorage.setItem(draftKey, JSON.stringify({
        lines: [...sale.lines.values()], method: sale.method, tendered: sale.tendered,
        note: sale.note, requestId: sale.requestId, currency: sale.currency
      }));
    } catch {}
  }

  function currency() {
    return state.data.settings.currency || 'COP';
  }

  function money(value, code = currency()) {
    return new Intl.NumberFormat('es-CO', {
      style: 'currency', currency: code, currencyDisplay: 'narrowSymbol',
      minimumFractionDigits: 0, maximumFractionDigits: value % 1 ? 2 : 0
    }).format(value || 0);
  }

  function stockCell(line) {
    const product = productWith(line.productId);
    const variant = product?.variants.find(item => item.id === line.variantId);
    const size = variant?.sizes.find(item => item.id === line.sizeId);
    return { product, variant, size, stock: product?.archived ? 0 : size?.qty || 0 };
  }

  function counts() {
    let total = 0;
    let units = 0;
    let incomplete = false;
    let stockIssue = false;
    for (const line of sale.lines.values()) {
      units += line.qty;
      if (line.price === '' || !Number.isFinite(Number(line.price)) || Number(line.price) < 0) incomplete = true;
      else total += Math.round(Number(line.price) * 100) * line.qty;
      if (state.ready && stockCell(line).stock < line.qty) stockIssue = true;
    }
    return { total: total / 100, units, incomplete, stockIssue };
  }

  function templates() {
    const chooseSection = '<div class="sale-tabs" aria-label="Secciones de ventas">' +
      '<button class="btn" type="button" data-sale="new" aria-pressed="true">' + icon('shopping-bag') + ' Nueva venta</button>' +
      '<button class="btn" type="button" data-sale="history" aria-pressed="false">' + icon('history') + ' Historial</button></div>';
    panel.innerHTML = heading('Ventas', 'Cobra desde el mostrador o el celular.', chooseSection) +
      '<div id="sale-counter"><div class="sale-layout"><div class="panel sale-catalogue">' +
      '<div class="sale-panel-title"><div><h2>Productos</h2><p>Busca por nombre, SKU o variante.</p></div><span class="sale-panel-icon">' + icon('scan-barcode') + '</span></div>' +
      '<div class="sale-filters"><label class="search">' + icon('search') +
      '<input type="search" id="sale-search" placeholder="Nombre o código…" aria-label="Buscar productos para vender"><span class="shortcut" aria-hidden="true">/</span></label>' +
      '<label class="select-control">' + icon('tag') + '<select id="sale-category" aria-label="Categoría de venta"></select>' + icon('chevron-down') + '</label></div>' +
      '<div id="sale-products" class="sale-products"></div><div id="sale-product-footer"></div></div>' +
      '<aside class="panel sale-cart" aria-labelledby="sale-cart-title"><div class="sale-panel-title" id="sale-cart-heading" tabindex="-1"><div><div class="inline"><h2 id="sale-cart-title">Carrito</h2>' +
      '<span class="count" id="sale-line-count" aria-live="polite">0</span></div><p id="sale-cart-caption">Elige lo que vas a vender.</p></div><span class="sale-panel-icon">' + icon('shopping-cart') +
      '</span></div><form id="sale-checkout"><fieldset id="sale-fieldset"><div id="sale-lines" class="sale-lines"></div>' +
      '<div id="sale-payment" class="sale-payment" hidden><h3>Medio de pago</h3><div class="sale-methods">' +
      Object.entries(methods).map(([key, [label, glyph]]) => '<button class="btn sale-method" data-sale="method" data-method="' + key + '" aria-pressed="' + (key === sale.method) +
        '" type="button">' + icon(glyph) + ' ' + h(label) + '</button>').join('') + '</div><div id="sale-cash" class="sale-cash">' +
      field('Efectivo recibido', 'tendered', sale.tendered, { type: 'number', min: 0, max: 999999999999, step: '0.01', inputmode: 'decimal', placeholder: 'Importe exacto' }) +
      '<div class="sale-change"><span>Cambio</span><strong id="sale-change">—</strong></div></div><details class="sale-note"><summary>Agregar nota</summary>' +
      field('Nota de la venta', 'note', sale.note, { max: 300, placeholder: 'Ej. Número de transferencia' }) + '</details></div>' +
      '<div class="sale-total"><span>Total a cobrar</span><strong id="sale-total">$0</strong></div><div id="sale-error" class="form-error" role="alert" hidden></div>' +
      '<div class="sale-checkout-foot"><button type="submit" class="btn primary wide" id="sale-charge">' + icon('circle-check') + '<span id="sale-charge-text">Confirmar cobro</span></button></div>' +
      '</fieldset></form></aside></div><button type="button" id="sale-mobile-cart" class="sale-mobile-cart" data-sale="jump" hidden>' +
      icon('shopping-cart') + '<span>Ver carrito <b id="sale-mobile-count">0</b></span><strong id="sale-mobile-total">$0</strong>' + icon('chevron-up') + '</button></div>' +
      '<div id="sale-history" hidden><div class="panel sale-history-panel"><div class="sale-panel-title"><div><h2>Historial de ventas</h2><p>Consulta los cobros y las anulaciones.</p></div>' +
      '<span class="sale-panel-icon">' + icon('receipt-text') + '</span></div><div class="sale-filters"><label class="search">' + icon('search') +
      '<input type="search" id="sale-history-search" aria-label="Buscar ventas" placeholder="Folio, producto o medio de pago…"></label>' +
      '<label class="select-control">' + icon('sliders-horizontal') + '<select id="sale-history-filter" aria-label="Estado de venta"><option value="">Todos los estados</option>' +
      '<option value="completada">Completadas</option><option value="anulada">Anuladas</option></select>' + icon('chevron-down') + '</label></div><div id="sale-history-results"></div></div></div>';
    if ('IntersectionObserver' in window) {
      const observer = new IntersectionObserver(entries => {
        panel.classList.toggle('sale-cart-visible', entries[0].isIntersecting);
      }, { threshold: 0.65 });
      observer.observe($('#sale-charge', panel));
    }
    const details = $('.sale-note', panel);
    details.open = Boolean(sale.note);
  }

  function catalogue() {
    const query = normalize(sale.query);
    return state.data.products.filter(product => !product.archived && (!sale.category || product.category === sale.category) &&
      normalize([product.name, product.sku, ...product.variants.map(variant => variant.name)].join(' ')).includes(query))
      .sort((a, b) => Number(!a.units) - Number(!b.units) || a.name.localeCompare(b.name, 'es'));
  }

  function paintCatalogue() {
    const select = $('#sale-category', panel);
    if (sale.category && !state.data.categories.some(category => category.id === sale.category)) sale.category = '';
    select.innerHTML = '<option value="">Todas las categorías</option>' + state.data.categories.map(category =>
      '<option value="' + h(category.id) + '">' + h(category.name) + '</option>').join('');
    select.value = sale.category;
    const products = catalogue();
    $('#sale-products', panel).innerHTML = products.length ? products.slice(0, sale.limit).map(product => {
      const price = product.price ? money(product.price) : 'Precio pendiente';
      return '<article class="sale-product"><div class="sale-product-info">' + thumb(product) + '<div><strong>' + h(product.name) +
        '</strong><small>' + h(product.sku || 'Sin código') + '</small></div></div><div class="sale-product-price">' + h(price) +
        '</div><div class="sale-product-meta">' + tag(product) + '<span class="sale-availability">' +
        (product.units ? h(num(product.units) + ' disp.') : 'Agotado') + '</span></div>' +
        '<button type="button" class="btn sale-add" data-sale="pick" data-id="' + h(product.id) + '" aria-label="Añadir ' +
        h(product.name) + '" ' + (!product.units ? 'disabled' : '') + '>' + icon('plus') + '<span>Añadir</span></button></article>';
    }).join('') : state.ready ?
      empty('No hay productos para mostrar', sale.query || sale.category ? 'Cambia la búsqueda o la categoría.' : 'Agrega productos con stock en el inventario.', 'package-search',
        sale.query || sale.category ? '<button type="button" class="btn" data-sale="clear-search">Limpiar búsqueda</button>' :
          '<a class="btn" href="#inventario">' + icon('layout-grid') + ' Ir al inventario</a>') :
      empty('Conectando con el inventario', 'Los productos aparecerán al conectar con el computador.', 'wifi');
    $('#sale-product-footer', panel).innerHTML = products.length > sale.limit ?
      '<div class="sale-list-footer"><span>' + num(sale.limit) + ' de ' + num(products.length) + '</span><button type="button" class="btn" data-sale="more-products">' +
      icon('chevrons-down') + ' Ver más</button></div>' : '';
  }

  function cartRows() {
    $('#sale-lines', panel).innerHTML = sale.lines.size ? [...sale.lines.values()].map(line => {
      const { product, variant, size, stock } = stockCell(line);
      const detail = (variant?.name || line.variant) + ' · ' + (size?.label || line.size);
      return '<div class="sale-line" data-line="' + h(line.key) + '"><div class="sale-line-head"><div><strong>' + h(product?.name || line.name) +
        '</strong><small>' + h(detail) + '</small></div><button type="button" class="btn icon" data-sale="remove" aria-label="Quitar ' +
        h(line.name) + '">' + icon('trash-2') + '</button></div><div class="sale-line-controls"><div class="sale-line-qty"><span>Cantidad</span><div class="stepper">' +
        '<button type="button" class="btn icon" data-sale="bump" data-delta="-1" aria-label="Restar una unidad de ' + h(line.name) +
        '">' + icon('minus') + '</button><output aria-label="Cantidad para ' + h(line.name) + '">' + num(line.qty) +
        '</output><button type="button" class="btn icon" data-sale="bump" data-delta="1" aria-label="Sumar una unidad de ' + h(line.name) + '">' +
        icon('plus') + '</button></div></div><label class="field sale-line-price"><span>Precio unitario</span><input type="number" class="sale-price-input" min="0" max="999999999999" step="0.01" value="' +
        h(line.price) + '" inputmode="decimal" aria-label="Precio unitario de ' + h(line.name) + '" placeholder="Ingresar"></label><div class="sale-line-subtotal"><span>Subtotal</span><strong>' +
        (line.price !== '' ? h(money(Math.round(Number(line.price) * 100) * line.qty / 100)) : '—') + '</strong></div></div>' +
        (stock < line.qty && state.ready ? '<p class="sale-stock-alert">' + (stock ? 'Disponibles ahora: ' + num(stock) : 'Talla sin stock disponible.') + '</p>' : '') + '</div>';
    }).join('') : empty('Tu carrito está vacío', 'Añade un producto para empezar.', 'shopping-cart');
  }

  function updateUnitPrice(input) {
    const row = input.closest('[data-line]');
    const line = sale.lines.get(row?.dataset.line);
    if (!line) return;
    line.price = input.value;
    $('.sale-line-subtotal strong', row).textContent = input.value !== '' ? money(Math.round(Number(input.value) * 100) * line.qty / 100) : '—';
    storeDraft();
    updateTotals();
  }

  function updateTotals() {
    const { total, units, incomplete, stockIssue } = counts();
    const currentCurrency = currency();
    $('#sale-line-count', panel).textContent = num(units);
    $('#sale-mobile-count', panel).textContent = num(units);
    $('#sale-total', panel).textContent = money(total, currentCurrency);
    $('#sale-mobile-total', panel).textContent = money(total, currentCurrency);
    $('#sale-mobile-cart', panel).hidden = !units;
    $('#sale-payment', panel).hidden = !units;
    $('#sale-cash', panel).hidden = sale.method !== 'efectivo';
    $('#sale-cart-caption', panel).textContent = !units ? 'Elige lo que vas a vender.' : (units === 1 ? '1 unidad' : num(units) + ' unidades') + ' en esta venta.';
    $('#sale-charge', panel).disabled = !units || sale.busy;
    $('#sale-charge-text', panel).textContent = sale.busy ? 'Registrando…' : 'Confirmar cobro';
    if (sale.method === 'efectivo') {
      const received = sale.tendered === '' ? total : Number(sale.tendered);
      const delta = (Math.round(received * 100) - Math.round(total * 100)) / 100;
      const output = $('#sale-change', panel);
      output.textContent = incomplete ? '—' : (delta < 0 ? 'Faltan ' + money(-delta) : money(delta));
      output.classList.toggle('is-short', delta < 0 && !incomplete);
      $('#sale-checkout', panel).elements.tendered.placeholder = incomplete ? 'Importe exacto' : money(total) + ' exacto';
    }
    for (const button of $$('[data-sale=method]', panel)) button.setAttribute('aria-pressed', String(button.dataset.method === sale.method));
    if (stockIssue) showError('Cambió el stock de un producto del carrito. Revisa las cantidades.');
  }

  function showError(message = '') {
    const box = $('#sale-error', panel);
    box.textContent = message;
    box.hidden = !message;
  }

  function rowAction(product, variant, size) {
    if (sale.busy) return;
    const key = product.id + '/' + variant.id + '/' + size.id;
    const current = sale.lines.get(key);
    if ((current?.qty || 0) >= size.qty) return tell('Agregaste todo el stock disponible de esta talla.', true);
    if (!sale.lines.size) sale.currency = currency();
    sale.lines.set(key, current ? { ...current, qty: current.qty + 1 } : {
      key, productId: product.id, variantId: variant.id, sizeId: size.id, name: product.name,
      variant: variant.name, size: size.label, qty: 1, price: product.price || ''
    });
    storeDraft();
    showError();
    cartRows();
    updateTotals();
    icons();
  }

  function pick(id) {
    if (sale.busy) return;
    const product = productWith(id);
    if (!product || product.archived || !product.units) return tell('Este producto no tiene stock disponible.', true);
    const available = product.variants.flatMap(variant => variant.sizes.filter(size => size.qty > 0).map(size => ({ variant, size })));
    if (available.length === 1) {
      rowAction(product, available[0].variant, available[0].size);
      return;
    }
    let variant = available[0].variant;
    const content = '<div class="stack"><label class="field"><span>Variante</span><select name="variant">' +
      product.variants.map(item => '<option value="' + h(item.id) + '"' + (item.id === variant.id ? ' selected' : '') + '>' + h(item.name) +
        '</option>').join('') + '</select></label><div class="sale-size-picker" id="sale-size-picker"></div></div>';
    const form = showModal('Elegir talla', product.name, content, cancel('Cerrar'));
    function renderSizes() {
      $('#sale-size-picker', form).innerHTML = variant.sizes.map(size => {
        const key = product.id + '/' + variant.id + '/' + size.id;
        const remaining = size.qty - (sale.lines.get(key)?.qty || 0);
        return '<button type="button" class="btn sale-size-option" data-size="' + h(size.id) + '" ' + (remaining <= 0 ? 'disabled' : '') +
          '><strong>' + h(size.label) + '</strong><small>' + (remaining > 0 ? num(remaining) + ' disponibles' : 'Sin unidades libres') + '</small></button>';
      }).join('');
    }
    form.elements.variant.addEventListener('change', () => {
      variant = product.variants.find(item => item.id === form.elements.variant.value);
      renderSizes();
    });
    form.addEventListener('click', event => {
      const control = event.target.closest('[data-size]');
      if (!control) return;
      const current = productWith(product.id);
      const selected = current?.variants.find(item => item.id === variant.id);
      const size = selected?.sizes.find(item => item.id === control.dataset.size);
      modal.close();
      if (!size || current.archived || size.qty < 1) return tell('Cambió el stock disponible. Selecciona la talla otra vez.', true);
      rowAction(current, selected, size);
    });
    renderSizes();
  }

  function alter(button) {
    const key = button.closest('[data-line]')?.dataset.line;
    const line = sale.lines.get(key);
    if (!line) return;
    if (button.dataset.sale === 'remove') sale.lines.delete(key);
    else {
      const next = line.qty + Number(button.dataset.delta);
      if (next < 1) return;
      if (next > line.qty && next > stockCell(line).stock) return tell('No quedan más unidades disponibles de esta talla.', true);
      line.qty = next;
    }
    const buttonAction = button.dataset.sale;
    const delta = button.dataset.delta;
    storeDraft();
    showError();
    cartRows();
    updateTotals();
    icons();
    if (buttonAction === 'bump') {
      const row = $$('[data-line]', panel).find(item => item.dataset.line === key);
      $('button[data-delta="' + delta + '"]', row)?.focus({ preventScroll: true });
    }
  }

  function version() {
    const recent = state.data.sales || [];
    return (state.data.saleCount || 0) + '|' + recent.map(item => item.id + ':' + item.status).join(';');
  }

  function historyRows() {
    if (sale.mode !== 'history') return;
    const query = normalize(sale.historyQuery);
    const entries = (sale.archive || state.data.sales || []).filter(entry => {
      const text = [entry.folio, entry.note, methods[entry.method]?.[0], ...entry.lines.flatMap(line => [line.product, line.sku])].join(' ');
      return (!sale.historyFilter || entry.status === sale.historyFilter) && normalize(text).includes(query);
    });
    const html = entries.slice(0, sale.historyLimit).map(entry => {
      const units = entry.lines.reduce((sum, line) => sum + line.qty, 0);
      return '<button type="button" class="sale-history-row" data-sale="receipt" data-id="' + h(entry.id) + '"><div class="sale-history-ref">' +
        '<span class="sale-history-icon">' + icon('receipt-text') + '</span><div><strong>' + h(entry.folio) + '</strong><small>' + h(date(entry.at)) + '</small></div></div>' +
        '<span class="sale-history-units">' + num(units) + (units === 1 ? ' unidad' : ' unidades') + '</span><span class="sale-history-method">' +
        h(methods[entry.method]?.[0] || entry.method) + '</span><span class="badge ' + (entry.status === 'anulada' ? 'out' : 'good') + '">' +
        (entry.status === 'anulada' ? 'Anulada' : 'Completada') + '</span><strong class="sale-history-total">' + h(money(entry.total, entry.currency)) +
        '</strong>' + icon('chevron-right') + '</button>';
    }).join('');
    $('#sale-history-results', panel).innerHTML = html || empty('No hay ventas para mostrar',
      query || sale.historyFilter ? 'Cambia la búsqueda o el estado.' : 'Las ventas registradas aparecerán aquí.', 'receipt-text');
    if (entries.length > sale.historyLimit) {
      $('#sale-history-results', panel).insertAdjacentHTML('beforeend', '<div class="sale-list-footer"><span>' + num(sale.historyLimit) + ' de ' + num(entries.length) +
        '</span><button type="button" class="btn" data-sale="more-history">' + icon('chevrons-down') + ' Ver más</button></div>');
    }
    icons();
  }

  async function fullHistory() {
    const current = version();
    if ((state.data.saleCount || 0) <= (state.data.sales || []).length || sale.archiveVersion === current) return;
    sale.archiveVersion = current;
    try {
      const all = await api('ventas');
      if (sale.archiveVersion !== current) return;
      sale.archive = all;
      historyRows();
    } catch (error) {
      sale.archiveVersion = '';
      tell(error.message, true);
    }
  }

  function receipt(entry) {
    if (!entry) return;
    const isVoid = entry.status === 'anulada';
    const cash = entry.method === 'efectivo';
    const header = '<div class="receipt-summary"><div><small>Total de la venta</small><strong>' + h(money(entry.total, entry.currency)) +
      '</strong></div><span class="badge ' + (isVoid ? 'out">Anulada' : 'good">Completada') + '</span></div>';
    const details = '<div class="form-grid"><div><strong>Medio de pago</strong><p>' + h(methods[entry.method]?.[0] || entry.method) +
      '</p></div>' + (!cash ? '' : '<div><strong>Efectivo y cambio</strong><p>' + h(money(entry.tendered, entry.currency)) + ' · ' +
        h(money(entry.change, entry.currency)) + '</p></div>') + '</div>';
    const lines = entry.lines.map(line => '<div class="receipt-item"><div><strong>' + h(line.product) + '</strong><small>' + h(line.variant + ' · ' + line.size) +
      ' · ' + num(line.qty) + ' × ' + h(money(line.price, entry.currency)) + '</small></div><strong>' + h(money(line.total, entry.currency)) + '</strong></div>').join('');
    const notes = (entry.note ? '<div><strong>Nota</strong><p class="notes">' + h(entry.note) + '</p></div>' : '') +
      (isVoid ? '<div class="notice-box"><strong>Anulación</strong><p>' + h(entry.voidReason) + '</p><small>' + h(date(entry.voidedAt)) + '</small></div>' : '');
    showModal('Venta ' + entry.folio, date(entry.at), '<div class="stack">' + header + details + lines + notes + '</div>',
      (sale.mode === 'history' && !isVoid ? '<button type="button" class="btn danger" data-sale="void" data-id="' + h(entry.id) +
        '">' + icon('rotate-ccw') + ' Anular venta</button>' : '') + cancel('Cerrar'));
  }

  function findSale(id) {
    return (state.data.sales || []).find(entry => entry.id === id) || sale.archive?.find(entry => entry.id === id);
  }

  function voidReceipt(entry) {
    if (!entry || entry.status === 'anulada') return;
    const content = '<div class="stack"><p>Las unidades volverán al inventario. Si recibiste un pago, haz la devolución por el medio correspondiente.</p>' +
      field('Motivo de la anulación', 'reason', '', { required: true, max: 300, placeholder: 'Ej. Se registró dos veces' }) + '</div>';
    showModal('Anular venta ' + entry.folio, '', content, cancel() + submit('Anular y devolver stock', 'rotate-ccw'), async (form, key, active) => {
      const result = await mutation('ventas/' + entry.id + '/anular', 'POST', { reason: form.elements.reason.value }, key);
      if (sale.archive) sale.archive = sale.archive.map(item => item.id === entry.id ? result.sale : item);
      if (active()) receipt(result.sale);
      tell('Venta anulada. Unidades devueltas al inventario.');
    });
  }

  function render() {
    if (!panel.childElementCount) templates();
    const current = version();
    if (sale.currentVersion !== current) {
      sale.currentVersion = current;
      sale.archive = null;
    }
    if (sale.mode === 'new') {
      paintCatalogue();
      if (!panel.contains(document.activeElement) || !document.activeElement.matches('.sale-price-input')) cartRows();
      updateTotals();
    } else {
      historyRows();
      fullHistory();
    }
    icons();
  }

  function setMode(mode) {
    sale.mode = mode;
    $('#sale-counter', panel).hidden = mode !== 'new';
    $('#sale-history', panel).hidden = mode !== 'history';
    for (const button of $$('[data-sale=new], [data-sale=history]', panel)) button.setAttribute('aria-pressed', String(button.dataset.sale === mode));
    render();
  }

  panel.addEventListener('click', event => {
    const button = event.target.closest('[data-sale]');
    if (!button || sale.busy) return;
    const task = button.dataset.sale;
    if (task === 'new' || task === 'history') setMode(task);
    if (task === 'pick') pick(button.dataset.id);
    if (task === 'remove' || task === 'bump') alter(button);
    if (task === 'method') {
      sale.method = button.dataset.method;
      storeDraft();
      showError();
      updateTotals();
    }
    if (task === 'jump') {
      $('#sale-cart-heading', panel).scrollIntoView({ block: 'start' });
      $('#sale-cart-heading', panel).focus({ preventScroll: true });
    }
    if (task === 'clear-search') {
      sale.query = '';
      sale.category = '';
      sale.limit = 24;
      $('#sale-search', panel).value = '';
      render();
    }
    if (task === 'more-products') {
      sale.limit += 24;
      paintCatalogue();
      icons();
    }
    if (task === 'more-history') {
      sale.historyLimit += 30;
      historyRows();
    }
    if (task === 'receipt') receipt(findSale(button.dataset.id));
  });

  panel.addEventListener('input', event => {
    const input = event.target;
    if (input.id === 'sale-search') {
      sale.query = input.value;
      sale.limit = 24;
      paintCatalogue();
      icons();
    }
    if (input.id === 'sale-history-search') {
      sale.historyQuery = input.value;
      sale.historyLimit = 30;
      historyRows();
    }
    if (input.matches('.sale-price-input')) updateUnitPrice(input);
    if (input.name === 'tendered' || input.name === 'note') {
      sale[input.name] = input.value;
      storeDraft();
      showError();
      updateTotals();
    }
  });

  panel.addEventListener('change', event => {
    if (event.target.id === 'sale-category') {
      sale.category = event.target.value;
      sale.limit = 24;
      paintCatalogue();
      icons();
    }
    if (event.target.id === 'sale-history-filter') {
      sale.historyFilter = event.target.value;
      sale.historyLimit = 30;
      historyRows();
    }
  });

  panel.addEventListener('submit', async event => {
    if (event.target.id !== 'sale-checkout') return;
    event.preventDefault();
    if (sale.busy || !sale.lines.size) return;
    showError();
    const { total, stockIssue, incomplete } = counts();
    if (stockIssue) return showError('Ajusta las cantidades a las existencias disponibles.');
    if (incomplete) {
      const price = $$('.sale-price-input', panel).find(input => input.value === '');
      price?.focus();
      showError('Completa el precio unitario de cada producto.');
      return;
    }
    if (sale.currency && sale.currency !== currency()) {
      sale.currency = currency();
      storeDraft();
      return showError('Cambió la moneda. Revisa los importes y confirma el cobro otra vez.');
    }
    if (sale.method === 'efectivo' && sale.tendered !== '' && Math.round(Number(sale.tendered) * 100) < Math.round(total * 100)) {
      return showError('El efectivo recibido es menor que el total.');
    }
    if (!sale.requestId) sale.requestId = requestKey();
    storeDraft(false);
    sale.busy = true;
    $('#sale-fieldset', panel).disabled = true;
    updateTotals();
    try {
      const { sale: entry } = await mutation('ventas', 'POST', {
        method: sale.method, currency: currency(), note: sale.note, tendered: sale.tendered, lines: [...sale.lines.values()]
      }, sale.requestId);
      sale.lines.clear();
      sale.note = '';
      sale.tendered = '';
      sale.currency = '';
      storeDraft();
      event.target.reset();
      event.target.elements.note.value = '';
      event.target.elements.tendered.value = '';
      $('.sale-note', panel).open = false;
      showError();
      if (state.view === 'ventas') receipt(entry);
      tell('Cobro ' + entry.folio + ' registrado. Inventario actualizado.');
    } catch (error) {
      showError(error.message);
      tell(error.message, true);
    } finally {
      sale.busy = false;
      $('#sale-fieldset', panel).disabled = false;
      render();
    }
  });

  modal.addEventListener('click', event => {
    const button = event.target.closest('[data-sale=void]');
    if (button) voidReceipt(findSale(button.dataset.id));
  });

  document.addEventListener('keydown', event => {
    if (modal.open || state.view !== 'ventas' || sale.mode !== 'new' || sale.busy) return;
    if (event.target.id === 'sale-search' && event.key === 'Enter') {
      event.preventDefault();
      const options = catalogue().filter(product => product.units);
      const exact = options.find(product => normalize(product.sku) === normalize(sale.query) && sale.query.trim());
      if (exact || options.length === 1) pick((exact || options[0]).id);
    }
    if (event.key === '/' && !event.target.matches('input, textarea, select, [contenteditable=true]') && !event.ctrlKey && !event.altKey && !event.metaKey) {
      event.preventDefault();
      $('#sale-search', panel).focus();
    }
  });

  window.almacenVentas = { render };
  if (state.view === 'ventas') render();
})();
