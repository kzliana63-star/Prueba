'use strict';
window.storeModel = (initial, operation) => {
  let db = initial;
  let cursor = 0;
  function randomUUID() {
    return operation.requestId + '-' + (++cursor);
  }
  function processPhoto(product, value) {
    if (!/^data:image\/jpeg;base64,[a-zA-Z0-9+/=]+$/.test(value)) reject('Foto inválida.');
    product.photo = value;
  }
class AppError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function reject(message, status = 400) {
  throw new AppError(status, message);
}

function clean(value, limit = 120) {
  return String(value ?? '').trim().slice(0, limit);
}

function required(value, field, limit) {
  const result = clean(value, limit);
  if (!result) reject('Escribe ' + field + '.');
  return result;
}

function integer(value, label, max = 9999999) {
  const number = Number(value ?? 0);
  if (!Number.isSafeInteger(number) || number < 0 || number > max) {
    reject(label + ' debe ser un número entero entre 0 y ' + max + '.');
  }
  return number;
}

function amount(value, label) {
  const number = Number(value ?? 0);
  if (!Number.isFinite(number) || number < 0 || number > 999999999999) {
    reject(label + ' debe ser un valor positivo válido.');
  }
  return Math.round(number * 100) / 100;
}

function slug(value) {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 38) || 'producto';
}

function log(next, product, variant, size, delta, type, note, saleId) {
  if (delta === 0) return;
  next.movements.push({
    id: randomUUID(), at: operation.at, productId: product.id, product: product.name,
    variant: variant.name, size, delta, type, note, ...(saleId ? { saleId } : {})
  });
}

function sizeIndex(product) {
  const cells = new Map();
  for (const variant of product?.variants || []) {
    for (const row of variant.sizes) {
      cells.set(variant.id + '/' + row.id, { variant, ...row });
    }
  }
  return cells;
}

function categoryFor(next, name) {
  return next.categories.find(category => category.name.toLocaleLowerCase('es') === name.toLocaleLowerCase('es'));
}

function createCategory(next, name) {
  const category = { id: randomUUID(), name };
  next.categories.push(category);
  return category;
}

function makeProduct(next, input, previous, imported = false) {
  if (!input || typeof input !== 'object') reject('Faltan los datos del producto.');
  const name = required(input.name, 'el nombre del producto');
  const id = previous?.id || randomUUID();
  const category = clean(input.category);
  if (category && !next.categories.some(item => item.id === category)) reject('La categoría ya no existe.');
  const rawVariants = input.variants;
  if (!Array.isArray(rawVariants) || rawVariants.length < 1 || rawVariants.length > 100) {
    reject('El producto debe tener entre 1 y 100 variantes.');
  }
  const variantNames = new Set();
  const variantIds = new Set();
  const variants = rawVariants.map(raw => {
    const variantName = required(raw?.name, 'el nombre de cada variante', 100);
    const normalized = variantName.toLocaleLowerCase('es');
    if (variantNames.has(normalized)) reject('La variante «' + variantName + '» está repetida.');
    variantNames.add(normalized);
    const old = previous?.variants.find(item => item.id === raw.id);
    const variantId = old?.id || randomUUID();
    if (variantIds.has(variantId)) reject('Hay una variante repetida.');
    variantIds.add(variantId);
    if (!Array.isArray(raw.sizes) || raw.sizes.length < 1 || raw.sizes.length > 100) {
      reject('Cada variante debe tener entre 1 y 100 tallas.');
    }
    const sizeNames = new Set();
    const sizeIds = new Set();
    const sizes = raw.sizes.map(row => {
      const label = required(row?.label, 'el nombre de cada talla', 50);
      const key = label.toLocaleLowerCase('es');
      if (sizeNames.has(key)) reject('La talla «' + label + '» está repetida en «' + variantName + '».');
      sizeNames.add(key);
      const sizeId = old?.sizes.find(item => item.id === row.id)?.id || randomUUID();
      if (sizeIds.has(sizeId)) reject('Hay una talla repetida.');
      sizeIds.add(sizeId);
      return { id: sizeId, label, qty: integer(row.qty, 'El stock') };
    });
    return { id: variantId, name: variantName, sizes };
  });
  const extra = (Array.isArray(input.extra) ? input.extra : []).slice(0, 200).map(field => ({
    label: clean(field?.label, 120), value: clean(field?.value, 2000)
  })).filter(field => field.label);
  const product = {
    id, name, folder: previous?.folder || slug(name) + '-' + id,
    sku: clean(input.sku, 100), category, cost: amount(input.cost, 'El costo'),
    price: amount(input.price, 'El precio'), notes: clean(input.notes, 3000),
    photo: input.removePhoto ? '' : previous?.photo || '', variants, extra,
    historicalIn: input.historicalIn === '' || input.historicalIn == null ? null : integer(input.historicalIn, 'Las entradas previas', 999999999),
    archived: previous?.archived || false, rev: (previous?.rev || 0) + 1,
    created: previous?.created || operation.at, updated: operation.at
  };
  const before = sizeIndex(previous);
  for (const [key, row] of sizeIndex(product)) {
    const delta = row.qty - (before.get(key)?.qty || 0);
    log(next, product, row.variant, row.label, delta, previous ? 'ajuste' : 'inicial',
      previous ? clean(input.adjustNote, 300) || 'Edición de stock' : imported ? 'Importación de Excel' : 'Stock inicial');
    before.delete(key);
  }
  for (const row of before.values()) log(next, product, row.variant, row.label, -row.qty, 'ajuste', 'Talla o variante eliminada');
  return product;
}

const saleMethods = new Set(['efectivo', 'transferencia', 'tarjeta', 'otro']);

function publicSale(sale) {
  const { requestId, ...visible } = sale;
  return visible;
}

function recordSale(next, input, requestId) {
  if (!saleMethods.has(input.method)) reject('Selecciona el medio de pago.');
  if (input.currency !== next.settings.currency) reject('Cambió la moneda del inventario. Revisa los precios y vuelve a cobrar.', 409);
  if (!Array.isArray(input.lines) || input.lines.length < 1 || input.lines.length > 200) reject('Agrega entre 1 y 200 referencias al carrito.');
  const sequence = (next.sales.at(-1)?.sequence || 0) + 1;
  const sale = {
    id: randomUUID(), sequence, folio: 'V-' + requestId.slice(0,10).toUpperCase(), at: operation.at,
    method: input.method, currency: next.settings.currency, note: clean(input.note, 300),
    status: 'completada', lines: [], total: 0, tendered: null, change: null, requestId
  };
  const used = new Set();
  const touched = new Set();
  let cents = 0;
  for (const row of input.lines) {
    const product = next.products.find(item => item.id === row?.productId);
    if (!product || product.archived) reject('Un producto del carrito ya no está disponible. Retíralo del carrito.', 409);
    const variant = product.variants.find(item => item.id === row.variantId);
    const size = variant?.sizes.find(item => item.id === row.sizeId);
    if (!size) reject('Cambió una talla o variante de «' + product.name + '». Agrégala de nuevo al carrito.', 409);
    const key = product.id + '/' + variant.id + '/' + size.id;
    if (used.has(key)) reject('Una talla está repetida en el carrito.');
    used.add(key);
    const qty = integer(row.qty, 'La cantidad de ' + product.name);
    if (qty < 1) reject('Agrega al menos una unidad de «' + product.name + '».');
    if (qty > size.qty) reject('Stock disponible: ' + size.qty + ' de «' + product.name + '», ' + variant.name + ' / ' + size.label + '.', 409);
    if (row.price === '' || row.price == null || !['number', 'string'].includes(typeof row.price)) reject('Indica el precio unitario de «' + product.name + '».');
    const price = amount(row.price, 'El precio de ' + product.name);
    const lineCents = Math.round(price * 100) * qty;
    cents += lineCents;
    if (!Number.isSafeInteger(cents) || cents > 99999999999900) reject('El total de la venta supera el máximo permitido.');
    sale.lines.push({
      productId: product.id, variantId: variant.id, sizeId: size.id,
      product: product.name, sku: product.sku, variant: variant.name, size: size.label,
      qty, price, total: lineCents / 100
    });
    size.qty -= qty;
    touched.add(product);
    log(next, product, variant, size.label, -qty, 'salida', 'Venta ' + sale.folio, sale.id);
  }
  sale.total = cents / 100;
  if (sale.method === 'efectivo') {
    const tendered = input.tendered === '' || input.tendered == null ? sale.total : amount(input.tendered, 'El efectivo recibido');
    const received = Math.round(tendered * 100);
    if (received < cents) reject('El efectivo recibido es menor que el total.');
    sale.tendered = tendered;
    sale.change = (received - cents) / 100;
  }
  updateProducts(touched, sale.at);
  next.sales.push(sale);
  return publicSale(sale);
}

function updateProducts(touched, at) {
  for (const product of touched) {
    product.rev++;
    product.updated = at;
  }
}

function voidSale(next, id, input) {
  const sale = next.sales.find(entry => entry.id === id);
  if (!sale) reject('No se encuentra la venta.', 404);
  if (sale.status === 'anulada') return publicSale(sale);
  const reason = required(input.reason, 'el motivo de la anulación', 300);
  const at = operation.at;
  const touched = new Set();
  for (const line of sale.lines) {
    const product = next.products.find(item => item.id === line.productId);
    if (!product) reject('Falta un producto de esta venta. No fue posible recuperar su stock.', 409);
    let variant = product.variants.find(item => item.id === line.variantId) ||
      product.variants.find(item => item.name.toLocaleLowerCase('es') === line.variant.toLocaleLowerCase('es'));
    if (!variant) {
      if (product.variants.length >= 100) reject('La prenda «' + product.name + '» alcanzó el máximo de variantes.', 409);
      variant = { id: line.variantId, name: line.variant, sizes: [] };
      product.variants.push(variant);
    }
    let size = variant.sizes.find(item => item.id === line.sizeId) ||
      variant.sizes.find(item => item.label.toLocaleLowerCase('es') === line.size.toLocaleLowerCase('es'));
    if (!size) {
      if (variant.sizes.length >= 100) reject('La variante «' + variant.name + '» alcanzó el máximo de tallas.', 409);
      size = { id: line.sizeId, label: line.size, qty: 0 };
      variant.sizes.push(size);
    }
    if (size.qty + line.qty > 9999999) reject('La devolución supera el máximo de stock por talla.', 409);
    size.qty += line.qty;
    touched.add(product);
    log(next, product, variant, size.label, line.qty, 'devolucion', 'Anulación ' + sale.folio + ' · ' + reason, sale.id);
  }
  sale.status = 'anulada';
  sale.voidedAt = at;
  sale.voidReason = reason;
  updateProducts(touched, at);
  return publicSale(sale);
}

function publicState() {
  const inTotals = new Map();
  for (const movement of db.movements) {
    if (movement.delta <= 0) continue;
    const totals = inTotals.get(movement.productId) || { initial: 0, in: 0 };
    if (movement.type === 'inicial') totals.initial += movement.delta;
    if (movement.type === 'entrada') totals.in += movement.delta;
    inTotals.set(movement.productId, totals);
  }
  return {
    settings: db.settings, categories: db.categories,
    products: db.products.map(product => {
      const units = product.variants.reduce((total, variant) => total + variant.sizes.reduce((sum, size) => sum + size.qty, 0), 0);
      const totals = inTotals.get(product.id) || { initial: 0, in: 0 };
      return { ...product, units, received: (product.historicalIn ?? totals.initial) + totals.in };
    }),
    movements: db.movements.slice(-500).reverse(), movementCount: db.movements.length,
    sales: db.sales.slice(-120).reverse().map(publicSale), saleCount: db.sales.length,
    addresses: [location.href.split("#")[0]]
  };
}

function mutate(route, method, input) {
  const requestId = clean(input.requestId, 80);
  const [, resource, id, action] = route.split('/');
  const existingSale = requestId && resource === 'ventas' && method === 'POST' && !id &&
    db.sales.find(sale => sale.requestId === requestId);
  if (existingSale) return { ok: true, sale: publicSale(existingSale) };
  if (requestId && Object.hasOwn(db.receipts, requestId)) return db.receipts[requestId];
  const next = structuredClone(db);
  let result = { ok: true };
  
  try {
    if (resource === 'productos' && method === 'POST' && !id) {
      const product = makeProduct(next, input);
      if (input.photo) processPhoto(product, input.photo);
      next.products.push(product);
      result.id = product.id;
    } else if (resource === 'productos' && id) {
      const index = next.products.findIndex(item => item.id === id);
      if (index === -1) reject('No se encuentra el producto.', 404);
      const product = next.products[index];
      if (action === 'movimiento' && method === 'POST') {
        if (product.archived) reject('Restaura el producto antes de registrar movimientos.', 409);
        const variant = product.variants.find(item => item.id === input.variantId);
        if (!variant) reject('La variante cambió. Abre el formulario de nuevo.', 409);
        const type = input.type;
        if (!['entrada', 'salida', 'ajuste'].includes(type)) reject('Selecciona un tipo de movimiento.');
        if (!Array.isArray(input.rows) || input.rows.length < 1 || input.rows.length > 100) reject('Agrega una cantidad.');
        if (type === 'ajuste' && product.rev !== input.rev) reject('El stock cambió en otro dispositivo. Abre el formulario de nuevo.', 409);
        if (new Set(input.rows.map(row => row?.id)).size !== input.rows.length) reject('Hay tallas repetidas en el movimiento.');
        let changes = 0;
        for (const row of input.rows) {
          const current = variant.sizes.find(size => size.id === row?.id);
          if (!current) reject('Una talla cambió. Abre el formulario de nuevo.', 409);
          const qty = integer(row.qty, 'La cantidad');
          const target = type === 'ajuste' ? qty : current.qty + (type === 'entrada' ? qty : -qty);
          if (target < 0) reject('La talla «' + current.label + '» solo tiene ' + current.qty + ' unidades.', 409);
          if (target > 9999999) reject('La talla supera el máximo de unidades.', 409);
          const delta = target - current.qty;
          if (delta) changes++;
          log(next, product, variant, current.label, delta, type, clean(input.note, 300));
          current.qty = target;
        }
        if (!changes) reject('Ingresa una cantidad que cambie el stock.');
        product.rev++;
        product.updated = operation.at;
      } else if (action === 'archivo' && method === 'POST') {
        product.archived = input.archived === true;
        product.rev++;
        product.updated = operation.at;
      } else if (!action && method === 'PUT') {
        if (product.rev !== input.rev) reject('El producto cambió en otro dispositivo. Cierra y vuelve a abrir la edición para ver los datos recientes.', 409);
        const updated = makeProduct(next, input, product);
        if (input.photo) processPhoto(updated, input.photo);
        next.products[index] = updated;
      } else reject('Operación no disponible.', 404);
    } else if (resource === 'ventas' && method === 'POST' && !id) {
      result.sale = recordSale(next, input, requestId);
    } else if (resource === 'ventas' && method === 'POST' && action === 'anular') {
      result.sale = voidSale(next, id, input);
    } else if (resource === 'categorias') {
      const category = next.categories.find(item => item.id === id);
      if (method === 'DELETE' && category) {
        if (next.products.some(item => item.category === id)) reject('Mueve primero los productos de esta categoría, incluso los archivados.', 409);
        next.categories = next.categories.filter(item => item.id !== id);
      } else if ((method === 'POST' && !id) || (method === 'PUT' && category)) {
        const name = required(input.name, 'el nombre de la categoría', 60);
        const duplicate = categoryFor(next, name);
        if (duplicate && duplicate.id !== id) reject('Ya existe una categoría con ese nombre.', 409);
        if (category) category.name = name;
        else result.id = createCategory(next, name).id;
      } else reject('No se encuentra la categoría.', 404);
    } else if (resource === 'configuracion' && method === 'PUT' && !id) {
      if (!['COP', 'USD', 'EUR', 'MXN', 'PEN', 'CLP', 'ARS'].includes(input.currency)) reject('Selecciona una moneda.');
      next.settings = { currency: input.currency, low: integer(input.low, 'El aviso de stock bajo', 99999) };
    } else if (resource === 'importar' && method === 'POST' && !id) {
      if (!Array.isArray(input.products) || input.products.length < 1 || input.products.length > 2500) reject('Importa entre 1 y 2.500 productos por archivo.');
      const currentSkus = new Set(next.products.map(item => item.sku.toLocaleLowerCase('es')).filter(Boolean));
      result.added = 0;
      result.skipped = 0;
      for (const item of input.products) {
        const code = clean(item.sku, 100).toLocaleLowerCase('es');
        if (code && currentSkus.has(code)) {
          result.skipped++;
          continue;
        }
        const name = clean(item.categoryName, 60);
        const category = name ? categoryFor(next, name) || createCategory(next, name) : null;
        next.products.push(makeProduct(next, { ...item, category: category?.id || '', removePhoto: false }, null, true));
        if (code) currentSkus.add(code);
        result.added++;
      }
    } else reject('Operación no disponible.', 404);

    if (requestId) {
      Object.defineProperty(next.receipts, requestId, { value: result, enumerable: true, configurable: true, writable: true });
      const keys = Object.keys(next.receipts);
      for (const key of keys.slice(0, Math.max(0, keys.length - 1000))) delete next.receipts[key];
    }
    db = next;
  } catch (error) {
    
    throw error;
  }
  return result;
}


  if (!operation) return publicState();
  const result = mutate('/' + operation.route, operation.method, operation.payload);
  return { db, result };
};
