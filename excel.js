'use strict';

(() => {
  const { $, $$, h, icon, icons, tell, heading, action, normalize, num, date, state, requestKey, loadScript, api, mutation } = window.inventory;
  const sheetLibrary = './vendor/xlsx.min.js';
  const fields = {
    name: ['Producto *', ['producto', 'nombre', 'nombre producto', 'nombre del producto', 'articulo', 'prenda', 'item', 'descripcion corta']],
    sku: ['Código / SKU', ['sku', 'codigo', 'codigo producto', 'referencia', 'ref', 'codigo de barras']],
    categoryName: ['Categoría', ['categoria', 'categorias', 'familia', 'linea', 'grupo', 'tipo de producto']],
    variant: ['Variante / estilo', ['variante', 'variantes', 'estilo', 'color', 'modelo', 'diseno', 'variante estilo']],
    size: ['Talla (por fila)', ['talla', 'tallas', 'tamano', 'size']],
    qty: ['Stock de la fila', ['stock', 'existencias', 'cantidad', 'unidades', 'disponible', 'stock actual', 'cantidad actual', 'cantidad disponible', 'inventario actual']],
    total: ['Total general', ['total', 'total general', 'stock total', 'total producto', 'total del producto', 'total unidades']],
    historicalIn: ['Entradas anteriores', ['entradas', 'entraron', 'ingresaron', 'cantidad ingresada', 'entradas anteriores', 'unidades recibidas', 'unidades ingresadas', 'entradas acumuladas']],
    cost: ['Costo unitario', ['costo', 'costo unitario', 'precio costo', 'precio compra', 'precio de compra', 'valor compra', 'valor costo']],
    price: ['Precio de venta', ['precio', 'precio venta', 'precio de venta', 'pvp', 'valor venta', 'valor', 'precio unitario']],
    notes: ['Notas', ['notas', 'nota', 'observaciones', 'descripcion', 'comentarios', 'detalle', 'proveedor observaciones']]
  };
  const model = { book: null, sheet: '', matrix: [], row: 1, file: '', imported: '', key: null };
  let opened = 0;

  function excelKey(value) {
    return normalize(value).replace(/[^a-z0-9]+/g, ' ').trim();
  }

  function guessSize(value) {
    const label = String(value ?? '').trim();
    const simple = /^(?:XXXS|XXS|XS|S|M|L|XL|XXL|XXXL|[2-6]XL|[0-9]{1,3}(?:[ .-][0-9]{1,3})?|ÚNICA|UNICA|OS)$/i;
    if (simple.test(label)) return label;
    const stripped = label.replace(/^(?:talla|stock|cantidad|unidades|tam[aá]ño)[ _:/-]+/i, '');
    return simple.test(stripped) ? stripped : '';
  }

  function guessHeader(matrix) {
    let best = { score: -1, index: 0 };
    matrix.slice(0, 15).forEach((row, index) => {
      const keys = row.map(excelKey);
      const score = Object.entries(fields).reduce((sum, [field, [, aliases]]) =>
        sum + (keys.some(key => aliases.includes(key)) ? (field === 'name' ? 9 : 2) : 0), 0);
      if (score > best.score) best = { score, index };
    });
    return best.index + 1;
  }

  function options(headers, gain, indexes, allow = true) {
    const blank = allow ? '<option value="">Sin asignar</option>' : '';
    return blank + headers.map((header, index) => '<option value="' + index + '"' + (String(index) === String(gain) ? ' selected' : '') +
      (indexes && !indexes.has(index) ? ' disabled' : '') + '>' + h(header || 'Columna ' + window.XLSX.utils.encode_col(index)) + '</option>').join('');
  }

  function render() {
    const section = $('#view-excel');
    if (section.childElementCount) return;
    section.innerHTML = heading('Importar Excel', 'Trae tu inventario actual y revisa las columnas antes de guardarlo.', action('Descargar plantilla', 'download', 'excel-template')) +
      '<div class="panel section-panel excel-card"><div class="stack"><div><h2>Archivo de inventario</h2><p>Formatos admitidos XLSX, XLS, XLSM y CSV. Puedes importar una fila por talla o una columna por talla.</p></div>' +
      '<div class="upload-controls"><label class="field upload-file"><span>Seleccionar archivo</span><input id="excel-file" type="file" accept=".xlsx,.xls,.xlsm,.csv"></label>' +
      '<label class="field" id="excel-sheet-field" hidden><span>Hoja</span><select id="excel-sheet"></select></label>' +
      '<label class="field" id="excel-row-field" hidden><span>Fila de títulos</span><input type="number" id="excel-row" min="1" max="500" inputmode="numeric" value="1"></label></div>' +
      '<div id="excel-status" role="status" aria-live="polite"></div><div id="excel-mapping"></div><div id="excel-result"></div></div></div>';
    $('#excel-file').addEventListener('change', loadFile);
    $('#excel-sheet').addEventListener('change', event => chooseSheet(event.target.value));
    $('#excel-row').addEventListener('change', event => {
      model.row = Math.min(500, Math.max(1, Number(event.target.value) || 1));
      event.target.value = model.row;
      renderMapping();
    });
    icons();
  }

  async function loadFile(event) {
    const file = event.target.files[0];
    const stamp = ++opened;
    if (!file) return;
    $('#excel-status').textContent = 'Leyendo archivo…';
    $('#excel-mapping').innerHTML = '';
    $('#excel-result').innerHTML = '';
    $('#excel-sheet-field').hidden = true;
    $('#excel-row-field').hidden = true;
    model.book = null;
    model.imported = '';
    try {
      if (file.size > 30 * 1024 * 1024) throw Error('El archivo supera 30 MB. Divídelo en archivos más pequeños.');
      await loadScript(sheetLibrary);
      const buffer = await file.arrayBuffer();
      if (stamp !== opened) return;
      let input = buffer;
      if (file.name.toLowerCase().endsWith('.csv')) {
        try { input = new TextDecoder('utf-8', { fatal: true }).decode(buffer); }
        catch { input = new TextDecoder('windows-1252').decode(buffer); }
        input = input.replace(/^\uFEFF/, '');
      }
      model.book = window.XLSX.read(input, { type: typeof input === 'string' ? 'string' : 'array', sheetRows: 15502, cellFormula: false, raw: typeof input === 'string' });
      model.file = file.name;
      const names = model.book.SheetNames;
      if (!names.length) throw Error('El archivo no tiene hojas para importar.');
      $('#excel-sheet').innerHTML = names.map(name => '<option value="' + h(name) + '">' + h(name) + '</option>').join('');
      $('#excel-sheet-field').hidden = false;
      $('#excel-row-field').hidden = false;
      chooseSheet(names.find(name => normalize(name) === 'tallas') || names[0]);
    } catch (error) {
      if (stamp !== opened) return;
      $('#excel-status').innerHTML = '<p class="notice-box">' + h(error.message || 'El archivo no se pudo leer.') + '</p>';
    }
  }

  function prepareDailyInventory(matrix) {
    const expected = ['no', 'producto', 'genero grupo', 'stock actual', 'stock base', 'entradas', 'marca', 'talla', 'precio cop'];
    const title = matrix.findIndex(row => expected.every((key, index) => excelKey(row[index]) === key));
    if (title < 0 || excelKey(matrix[title][9]) !== 'unidades vendidas por dia') return false;
    const days = matrix[title + 1] || [];
    const columns = matrix[title].slice(0, 9);
    columns[0] = 'SKU';
    columns[2] = 'Categoría';
    columns[4] = 'Stock base';
    columns[8] = 'Precio de venta';
    matrix[title] = columns.concat(days.slice(9).map(day => 'Ventas día ' + day), 'Variante');
    matrix[title + 1] = [];
    for (let index = title + 2; index < matrix.length; index++) {
      const row = matrix[index];
      if (excelKey(row[1]) === 'total unidades' || (!row[1] && /^(fuente|revisar nombre)\b/i.test(row[0]))) {
        matrix[index] = [];
        continue;
      }
      if (!row[1]) continue;
      if (/^\d+$/.test(String(row[0]))) row[0] = 'AB-' + String(row[0]).padStart(3, '0');
      if (row[3] === '') {
        const sold = row.slice(9).reduce((sum, value) => sum + (numeric(value, 'Ventas') ?? 0), 0);
        const base = numeric(row[4], 'Stock base');
        if (base != null) row[3] = base + (numeric(row[5], 'Entradas') ?? 0) - sold;
      }
      if (row[5] === '') row[5] = 0;
      if (!row[7]) row[7] = 'Sin detallar';
      row[matrix[title].length - 1] = 'Sin detallar';
    }
    return true;
  }

  function chooseSheet(name) {
    const sheet = model.book?.Sheets[name];
    if (!sheet) return;
    model.sheet = name;
    model.imported = '';
    $('#excel-sheet').value = name;
    const tools = window.XLSX.utils;
    const range = tools.decode_range(sheet['!ref'] || 'A1:A1');
    const limit = tools.decode_range(sheet['!fullref'] || sheet['!ref'] || 'A1:A1');
    if (limit.e.r > 15500 || limit.e.c >= 260) {
      model.matrix = [];
      $('#excel-status').innerHTML = '<p class="notice-box">La hoja supera 15.500 filas o 260 columnas. Divide la hoja o elimina las celdas sobrantes.</p>';
      $('#excel-mapping').innerHTML = '';
      $('#excel-result').innerHTML = '';
      return;
    }
    model.matrix = tools.sheet_to_json(sheet, { header: 1, raw: true, defval: '', blankrows: true, range: { s: { r: 0, c: 0 }, e: range.e } });
    const daily = prepareDailyInventory(model.matrix);
    for (const merge of daily ? [] : sheet['!merges'] || []) {
      if (merge.s.c !== merge.e.c || merge.e.r - merge.s.r > 100) continue;
      const value = model.matrix[merge.s.r]?.[merge.s.c];
      if (value === '' || value == null) continue;
      for (let index = merge.s.r + 1; index <= merge.e.r && index < model.matrix.length; index++) {
        if (model.matrix[index][merge.s.c] === '') model.matrix[index][merge.s.c] = value;
      }
    }
    model.row = guessHeader(model.matrix);
    $('#excel-row').value = model.row;
    $('#excel-status').textContent = model.file + ' · ' + name;
    renderMapping();
  }

  function renderMapping() {
    model.key = null;
    $('#excel-result').innerHTML = '';
    const headers = model.matrix[model.row - 1] || [];
    if (!headers.some(value => String(value).trim())) {
      $('#excel-mapping').innerHTML = '<p class="notice-box">La fila elegida está vacía. Indica la fila con los nombres de las columnas.</p>';
      return;
    }
    const mapped = {};
    const keys = headers.map(excelKey);
    const used = new Set();
    for (const [name, [, aliases]] of Object.entries(fields)) {
      const index = keys.findIndex((key, index) => aliases.includes(key) && !used.has(index));
      if (index !== -1) used.add(index);
      mapped[name] = index === -1 ? '' : index;
    }
    const selects = Object.entries(fields).map(([name, [label]]) => '<label class="field"><span>' + label + '</span><select data-map="' + name + '">' +
      options(headers, mapped[name]) + '</select></label>').join('');
    const sizes = headers.map((value, index) => '<label><input type="checkbox" data-size-col="' + index + '"' +
      (!used.has(index) && guessSize(value) ? ' checked' : '') + '><span>' + h(value || 'Columna ' + window.XLSX.utils.encode_col(index)) + '</span></label>').join('');
    $('#excel-mapping').innerHTML = '<div class="stack"><h2>Asignar columnas</h2><div class="map-grid">' + selects +
      '</div><p class="helper">Las columnas con datos que queden sin asignar se guardan como campos adicionales. Si hay tallas separadas por columnas, márcalas abajo. «Total general» se usa como stock cuando no hay un detalle por tallas.</p>' +
      '<details class="extra-details"><summary>Tallas en columnas separadas</summary><div class="checkbox-grid">' + sizes + '</div></details>' +
      '<div class="two-cols"><label class="field"><span>Agrupar filas de un producto</span><select id="excel-group"><option value="name">Nombre y categoría</option><option value="sku">Código / SKU (si existe)</option></select></label>' +
      '<label class="field"><span>Filas sin nombre</span><select id="excel-carry"><option value="">Ignorarlas y avisar</option><option value="yes">Continuar el producto de la fila anterior</option></select></label></div>' +
      '<div class="inline">' + action('Revisar importación', 'list-checks', 'excel-review', 'primary') + '</div></div>';
    $('#excel-mapping').addEventListener('change', invalidate, { once: true });
    icons();
  }

  function invalidate() {
    model.key = null;
    $('#excel-result').innerHTML = '';
    $('#excel-mapping').addEventListener('change', invalidate, { once: true });
  }

  function numeric(value, label, allowDecimal = false) {
    if (value === '' || value == null) return null;
    let number = value;
    if (typeof value !== 'number') {
      let plain = String(value).trim().replace(/\b(?:COP|USD|EUR|CLP|MXN|PEN|ARS)\b|[$€\s]/gi, '');
      if (plain === '' || /^[-–—]$/.test(plain)) return null;
      if (!/^-?\d+(?:[.,]\d+)*$/.test(plain)) throw Error(label + ' contiene «' + value + '».');
      const lastComma = plain.lastIndexOf(',');
      const lastPoint = plain.lastIndexOf('.');
      if (lastComma > -1 && lastPoint > -1) {
        plain = lastComma > lastPoint ? plain.replace(/\./g, '').replace(',', '.') : plain.replace(/,/g, '');
      } else if (/^\d{1,3}(?:[.,]\d{3})+$/.test(plain)) {
        plain = plain.replace(/[.,]/g, '');
      } else {
        plain = plain.replace(',', '.');
      }
      number = Number(plain);
    }
    if (!Number.isFinite(number) || number < 0 || (!allowDecimal && !Number.isSafeInteger(number))) throw Error(label + ' contiene una cantidad inválida («' + value + '»).');
    return number;
  }

  function scan() {
    const headers = model.matrix[model.row - 1] || [];
    const maps = Object.fromEntries($$('[data-map]').map(select => [select.dataset.map, select.value === '' ? -1 : Number(select.value)]));
    if (maps.name < 0) throw Error('Asigna la columna de producto.');
    const selected = Object.values(maps).filter(value => value >= 0);
    if (new Set(selected).size !== selected.length) throw Error('Asigna cada columna a un solo campo.');
    const wide = $$('[data-size-col]:checked').map(box => Number(box.dataset.sizeCol));
    if (wide.some(index => selected.includes(index))) throw Error('Una columna de talla también está asignada a otro campo.');
    const used = new Set([...selected, ...wide]);
    const customCols = headers.map((name, index) => ({ label: String(name || 'Columna ' + window.XLSX.utils.encode_col(index)).trim(), index })).filter(col => !used.has(col.index));
    const by = $('#excel-group').value;
    const carry = $('#excel-carry').value === 'yes';
    const products = new Map();
    const issues = [];
    const notices = [];
    let former = null;
    let sourceRows = 0;
    for (let index = model.row; index < model.matrix.length; index++) {
      const row = model.matrix[index];
      if (!row || !row.some(value => String(value).trim())) {
        former = null;
        continue;
      }
      if (row.every((value, col) => excelKey(value) === excelKey(headers[col]))) continue;
      const text = key => String(row[maps[key]] ?? '').trim();
      const directName = text('name');
      if (/^(?:total(?: general| inventario)?|sub ?total)$/i.test(directName)) {
        former = null;
        continue;
      }
      const name = directName || (carry ? former?.name : '');
      if (!name) {
        notices.push('Fila ' + (index + 1) + ' omitida porque no tiene producto.');
        continue;
      }
      const categoryName = text('categoryName') || (!directName ? former?.categoryName || '' : '');
      const sku = text('sku') || (!directName ? former?.sku || '' : '');
      former = { name, sku, categoryName };
      const key = by === 'sku' && sku ? 'sku:' + normalize(sku) : [normalize(name), normalize(categoryName)].join('|');
      try {
        const variantName = text('variant') || 'Estándar';
        const variantKey = normalize(variantName);
        const entries = numeric(row[maps.historicalIn], 'Entradas');
        const price = numeric(row[maps.price], 'Precio', true);
        const cost = numeric(row[maps.cost], 'Costo', true);
        const rowTotal = numeric(row[maps.total], 'Total');
        const rowQty = numeric(row[maps.qty], 'Stock');
        const values = wide.map(col => [guessSize(headers[col]) || String(headers[col]).trim() || window.XLSX.utils.encode_col(col), numeric(row[col], 'Talla ' + headers[col])]);
        const present = values.filter(([, qty]) => qty != null);
        const sizeLabel = text('size');
        if (sizeLabel && present.length) throw Error('Hay tallas por fila y por columna en la misma fila.');
        const sizes = present.length ? present : [[sizeLabel || 'Única', rowQty ?? rowTotal ?? 0]];
        const detail = sizes.reduce((sum, [, qty]) => sum + qty, 0);
        if (rowTotal != null && detail !== rowTotal && (present.length || !sizeLabel)) notices.push('Fila ' + (index + 1) + ': total ' + rowTotal + ' y detalle ' + detail + '. Se aplicará el detalle por talla.');
        let product = products.get(key);
        if (!product) {
          product = { name, sku, categoryName, cost, price, historicalIn: entries, notes: new Set(), variants: new Map(), extra: new Map() };
          products.set(key, product);
        }
        if (!product.sku && sku) product.sku = sku;
        for (const [field, value, label] of [['cost', cost, 'Costo en Excel'], ['price', price, 'Precio en Excel'], ['historicalIn', entries, 'Entradas en Excel']]) {
          if (product[field] == null) product[field] = value;
          else if (value != null && value !== product[field]) {
            addExtra(product, label + ' · ' + variantName + (sizeLabel ? ' · ' + sizeLabel : ''), value);
            notices.push('Fila ' + (index + 1) + ': ' + label.toLowerCase() + ' difiere para «' + name + '». Se conserva como campo adicional.');
          }
        }
        if (sku && sku !== product.sku) addExtra(product, 'Código · ' + variantName + (sizeLabel ? ' · ' + sizeLabel : ''), sku);
        if (text('notes')) product.notes.add(text('notes'));
        const variant = product.variants.get(variantKey) || { name: variantName, sizes: new Map() };
        for (const [label, qty] of sizes) {
          const normalized = normalize(label);
          const existing = variant.sizes.get(normalized);
          if (existing) existing.qty += qty;
          else variant.sizes.set(normalized, { label, qty });
        }
        product.variants.set(variantKey, variant);
        for (const { label, index: col } of customCols) {
          if (String(row[col] ?? '').trim()) addExtra(product, label, row[col]);
        }
        sourceRows++;
      } catch (error) { issues.push('Fila ' + (index + 1) + ': ' + error.message); }
    }
    const result = [...products.values()].map(product => ({
      ...product,
      variants: [...product.variants.values()].map(variant => ({ name: variant.name, sizes: [...variant.sizes.values()] })),
      notes: [...product.notes].join('\n'),
      extra: [...product.extra].map(([label, values]) => ({ label, value: [...values].join(' | ') }))
    }));
    return { products: result, issues, notices, sourceRows };
  }

  function addExtra(product, label, value) {
    const values = product.extra.get(label) || new Set();
    values.add(String(value).trim());
    product.extra.set(label, values);
  }

  function review() {
    const result = scan();
    const container = $('#excel-result');
    if (!result.products.length) throw Error(result.issues[0] || 'No se encontraron productos para importar.');
    if (result.products.length > 2500) throw Error('Divide el archivo. Se admiten hasta 2.500 productos por importación.');
    const existing = new Set(state.data.products.map(product => normalize(product.sku)).filter(Boolean));
    const seen = new Set();
    let duplicates = 0;
    const rows = result.products.map(product => {
      const key = normalize(product.sku);
      const skip = !!(key && (existing.has(key) || seen.has(key)));
      if (skip) duplicates++;
      if (key) seen.add(key);
      const stock = product.variants.reduce((total, variant) => total + variant.sizes.reduce((sum, size) => sum + size.qty, 0), 0);
      return '<tr><td><strong>' + h(product.name) + '</strong></td><td>' + h(product.sku || '—') + '</td><td>' + h(product.categoryName || '—') +
        '</td><td>' + product.variants.length + '</td><td>' + num(stock) + '</td><td>' + h(skip ? 'Código repetido' : 'Nuevo') + '</td></tr>';
    });
    const details = [...result.issues, ...result.notices];
    const duplicatesText = duplicates ? ' Se omitirán ' + num(duplicates) + ' códigos repetidos.' : '';
    container.innerHTML = '<div class="stack"><h2>Vista previa</h2><p>' + num(result.sourceRows) + ' filas leídas · ' + num(result.products.length) + ' productos detectados.' + h(duplicatesText) +
      (model.imported === model.file + '|' + model.sheet ? ' Esta hoja ya se importó en esta sesión.' : '') + '</p>' +
      (details.length ? '<details class="extra-details"' + (result.issues.length ? ' open' : '') + '><summary>' + (result.issues.length ? 'Corrige los datos antes de importar' : 'Avisos de importación') +
        ' (' + details.length + ')</summary><div class="stack">' + details.slice(0, 30).map(line => '<p class="helper">' + h(line) + '</p>').join('') +
        (details.length > 30 ? '<p class="helper">Se muestran los primeros 30 avisos.</p>' : '') + '</div></details>' : '') +
      '<div class="table-wrap"><table class="preview-table"><thead><tr><th>Producto</th><th>Código</th><th>Categoría</th><th>Variantes</th><th>Stock</th><th>Importación</th></tr></thead><tbody>' +
      rows.slice(0, 15).join('') + '</tbody></table></div>' + (rows.length > 15 ? '<p class="helper">Se muestran los primeros 15 productos.</p>' : '') +
      '<div class="inline">' + action('Importar ' + num(result.products.length - duplicates) + (result.products.length - duplicates === 1 ? ' producto' : ' productos'), 'upload', 'excel-import', 'primary',
        result.issues.length || duplicates === result.products.length || model.imported === model.file + '|' + model.sheet ? 'disabled' : '') + '</div></div>';
    if (!model.key) model.key = requestKey();
    icons();
    return result;
  }

  function makeWorkbook() { return window.XLSX.utils.book_new(); }
  function append(book, name, rows, widths) {
    const sheet = window.XLSX.utils.aoa_to_sheet(rows);
    if (widths) sheet['!cols'] = widths.map(wch => ({ wch }));
    window.XLSX.utils.book_append_sheet(book, sheet, name);
  }
  const detailHeaders = ['Producto', 'SKU', 'Categoría', 'Variante', 'Talla', 'Stock', 'Costo unitario', 'Precio de venta', 'Entradas anteriores', 'Notas'];

  async function template() {
    await loadScript(sheetLibrary);
    const book = makeWorkbook();
    append(book, 'Tallas', [detailHeaders.concat('Proveedor'),
      ['Camiseta de ejemplo', 'CAM-01', 'Camisetas', 'Negra', 'S', 5, 25000, 60000, 12, '', 'Proveedor A'],
      ['Camiseta de ejemplo', 'CAM-01', 'Camisetas', 'Negra', 'M', 7, 25000, 60000, 12, '', 'Proveedor A'],
      ['Camiseta de ejemplo', 'CAM-01', 'Camisetas', 'Blanca', 'M', 0, 25000, 60000, 12, '', 'Proveedor A']
    ], [25, 13, 15, 15, 10, 10, 15, 15, 19, 23, 20]);
    append(book, 'Ejemplo por columnas', [
      ['Producto', 'SKU', 'Categoría', 'Estilo', 'S', 'M', 'L', 'Total general', 'Costo', 'Precio'],
      ['Camiseta de ejemplo', 'CAM-01', 'Camisetas', 'Negra', 5, 7, 0, 12, 25000, 60000]
    ]);
    window.XLSX.writeFile(book, 'Almacen-plantilla.xlsx');
  }

  async function exportData() {
    await loadScript(sheetLibrary);
    const [fresh, moves, sales] = await Promise.all([api('estado'), api('historial'), api('ventas')]);
    const products = fresh.products;
    const categories = new Map(fresh.categories.map(category => [category.id, category.name]));
    const extras = [...new Set(products.flatMap(product => product.extra.map(field => field.label)))];
    const workbook = makeWorkbook();
    append(workbook, 'Productos', [
      ['Producto', 'SKU', 'Categoría', 'Stock total', 'Variantes', 'Costo unitario', 'Precio de venta', 'Entradas acumuladas', 'Estado', 'Notas', ...extras],
      ...products.map(product => [product.name, product.sku, categories.get(product.category), product.units, product.variants.length,
        product.cost, product.price, product.received, product.archived ? 'Archivado' : 'Activo', product.notes,
        ...extras.map(label => product.extra.find(field => field.label === label)?.value || '')])
    ], [30, 15, 20, 13, 10, 16, 16, 20, 13, 30]);
    append(workbook, 'Tallas', [detailHeaders.concat(extras), ...products.filter(product => !product.archived).flatMap(product =>
      product.variants.flatMap(variant => variant.sizes.map(size => [
        product.name, product.sku, categories.get(product.category), variant.name, size.label, size.qty,
        product.cost, product.price, product.received, product.notes, ...extras.map(label => product.extra.find(field => field.label === label)?.value || '')
      ])))], [30, 15, 20, 17, 10, 10, 16, 16, 20, 30]);
    append(workbook, 'Movimientos', [
      ['Fecha', 'Producto', 'Variante', 'Talla', 'Tipo', 'Unidades', 'Nota'],
      ...moves.map(move => [date(move.at), move.product, move.variant, move.size, move.type, move.delta, move.note])
    ], [23, 30, 17, 10, 15, 13, 30]);
    append(workbook, 'Categorías', [['Categoría'], ...fresh.categories.map(category => [category.name])], [24]);
    append(workbook, 'Ventas', [
      ['Folio', 'Fecha', 'Estado', 'Medio de pago', 'Moneda', 'Total', 'Pago en efectivo', 'Cambio', 'Nota', 'Fecha de anulación', 'Motivo de anulación'],
      ...sales.map(entry => [entry.folio, date(entry.at), entry.status, entry.method, entry.currency,
        entry.total, entry.tendered, entry.change, entry.note, entry.voidedAt ? date(entry.voidedAt) : '', entry.voidReason])
    ], [15, 23, 15, 17, 12, 16, 17, 16, 30, 23, 30]);
    append(workbook, 'Detalle de ventas', [
      ['Folio', 'Estado', 'Producto', 'SKU', 'Variante', 'Talla', 'Cantidad', 'Precio unitario', 'Subtotal', 'Moneda'],
      ...sales.flatMap(entry => entry.lines.map(line => [entry.folio, entry.status, line.product, line.sku,
        line.variant, line.size, line.qty, line.price, line.total, entry.currency]))
    ], [15, 15, 30, 16, 20, 15, 12, 18, 16, 12]);
    window.XLSX.writeFile(workbook, 'Almacen-inventario.xlsx');
    tell('Excel exportado.');
  }

  document.addEventListener('click', async event => {
    const button = event.target.closest('[data-action^="excel-"]');
    if (!button) return;
    const task = button.dataset.action;
    const status = $('#excel-status');
    button.disabled = true;
    try {
      if (task === 'excel-template') await template();
      if (task === 'excel-review') review();
      if (task === 'excel-import') {
        const result = scan();
        if (result.issues.length || !model.key) throw Error('Revisa los datos antes de importar.');
        const done = await mutation('importar', 'POST', { products: result.products }, model.key);
        model.imported = model.file + '|' + model.sheet;
        status.innerHTML = '<div class="notice-box ok">' + num(done.added) + (done.added === 1 ? ' producto agregado. ' : ' productos agregados. ') + num(done.skipped) + (done.skipped === 1 ? ' código repetido omitido.' : ' códigos repetidos omitidos.') + '</div>';
        $('#excel-result').innerHTML = '<div class="inline"><a class="btn primary" href="#inventario">' + icon('layout-grid') + ' Ver inventario</a></div>';
        icons();
        tell('Inventario importado.');
      }
    } catch (error) {
      tell(error.message, true);
      if (task !== 'excel-template' && status) status.innerHTML = '<p class="notice-box">' + h(error.message) + '</p>';
    } finally { button.disabled = false; }
  });

  window.inventoryExcel = { render, export: exportData };
  if (state.view === 'excel') render();
})();
