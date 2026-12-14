'use strict';
(() => {
  const endpoint = 'https://vnofucgnhiuedmapfovd.supabase.co/rest/v1/rpc/boutique_sync';
  const apikey = 'sb_publishable_EtsJzN5t4jii_kuaeJtorA_7IuDmIL4';
  const access = document.querySelector('#access');
  const banner = document.querySelector('#sync-message');
  const loginError = document.querySelector('#auth-error');
  const scope = 'andre-boutique-v1';
  let session;
  let connected = false;
  let conflict = '';
  let lastCheck = 0;
  const storage = new Promise((resolve,reject) => {
    const request = indexedDB.open(scope, 1);
    request.onupgradeneeded = () => request.result.createObjectStore('local');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

  async function local(mode, value) {
    const db = await storage;
    return new Promise((resolve,reject) => {
      const tx = db.transaction('local', mode === 'read' ? 'readonly' : 'readwrite');
      const store = tx.objectStore('local');
      const request = mode === 'read' ? store.get('session') :
        mode === 'clear' ? store.clear() : store.put(value,'session');
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error);
    });
  }

  async function remote(key, revision, content = null) {
    const response = await fetch(endpoint, {
      method: 'POST', headers: { apikey, 'Content-Type':'application/json' },
      body: JSON.stringify({access_key:key,known_revision:revision,new_content:content}),
      signal: AbortSignal.timeout(12000), cache:'no-store'
    });
    if (!response.ok) {
      const error = new Error([401,403].includes(response.status) ? 'Comprueba el correo y la clave.' : 'Supabase no pudo sincronizar. Código ' + response.status);
      error.http = response.status;
      throw error;
    }
    return response.json();
  }

  function status() {
    if (session?.pending.length) return 'Pendientes: ' + session.pending.length;
    return connected ? 'Sincronizado' : 'Sin conexión';
  }

  function updateBanner() {
    const count = session?.pending.length || 0;
    banner.hidden = connected && !count && !conflict;
    banner.textContent = conflict || (count ? count + ' cambios guardados en este dispositivo. Pendientes de sincronizar.' :
      'Sin conexión. Los cambios se guardarán en este dispositivo.');
    document.querySelector('#status-label').textContent = status();
  }

  async function sync() {
    if (!navigator.onLine) {
      connected = false;
      updateBanner();
      return;
    }
    try {
      for (let attempt = 0; attempt < 4; attempt++) {
        const dirty = session.pending.length > 0;
        const response = await remote(session.key,session.revision,dirty ? session.db : null);
        connected = true;
        lastCheck = Date.now();
        conflict = '';
        if (response.saved) {
          session.revision = response.revision;
          session.pending = [];
          await local('save', session);
          return;
        }
        if (!response.content) return;
        let merged = response.content;
        try {
          for (const operation of session.pending) {
            merged = window.storeModel(merged,operation).db;
          }
        } catch (error) {
          conflict = 'Conflicto con otra caja. ' + error.message + ' Conserva una copia en Configuración antes de resolverlo.';
          return;
        }
        session.db = merged;
        session.revision = response.revision;
        await local('save',session);
        if (!dirty) return;
      }
    } catch (error) {
      connected = false;
      if (error.http) conflict = error.message + ' Los cambios quedan pendientes.';
    } finally {
      updateBanner();
    }
  }

  function api(route,method='GET',payload) {
    return navigator.locks.request(scope,async () => {
      session = await local('read');
      if (!session) {
        document.body.classList.add('locked');
        throw Error('Inicia sesión.');
      }
      if (method === 'GET') {
        if (Date.now()-lastCheck > 3500 || session.pending.length) await sync();
        if (route === 'ventas') return [...session.db.sales].reverse();
        if (route === 'historial') return [...session.db.movements].reverse();
        return window.storeModel(session.db);
      }
      if (session.pending.length) await sync();
      if (conflict) throw Error(conflict);
      const operation = {route,method,payload,requestId:payload.requestId,at:new Date().toISOString()};
      if (!operation.requestId) throw Error('Falta el identificador del cambio.');
      if (connected && navigator.onLine && !session.pending.length) {
        for (let attempt=0;attempt<4;attempt++) {
          const {db,result} = window.storeModel(session.db, operation);
          let response;
          try {
            response = await remote(session.key,session.revision,db);
          } catch (error) {
            if (error.http) throw error;
            connected = false;
            break;
          }
          session.db = response.saved ? db : response.content;
          session.revision = response.revision;
          await local('save',session);
          if (response.saved) {
            lastCheck = Date.now();
            updateBanner();
            return result;
          }
        }
        if (connected) throw Error('Hay cambios simultáneos. Intenta de nuevo.');
      }
      const {db,result} = window.storeModel(session.db,operation);
      const next = {...session,db,pending:[...session.pending,operation]};
      await local('save',next);
      session = next;
      updateBanner();
      return result;
    });
  }

  function unlock() {
    document.body.classList.remove('locked');
    access.reset();
    window.inventory.refresh(true);
  }

  access.onsubmit = async event => {
    event.preventDefault();
    const key = access.elements.email.value.trim().toLowerCase()+':'+access.elements.password.value.trim();
    const button = access.querySelector('button');
    button.disabled = true;
    loginError.textContent = 'Verificando acceso…';
    try {
      await navigator.locks.request(scope,async () => {
        const previous = await local('read');
        if (previous?.pending.length) throw Error('Hay una sesión con cambios pendientes. Recarga la página.');
        const data = await remote(key,-1);
        session = {key,revision:data.revision,db:data.content,pending:[]};
        await local('save',session);
        connected = true;
        lastCheck = Date.now();
      });
      loginError.textContent = '';
      unlock();
    } catch (error) {
      loginError.textContent = error.http ? error.message : 'Revisa tu conexión y abre la página en Chrome o Safari actualizado.';
    } finally { button.disabled = false; }
  };

  async function backup() {
    const snapshot = await local('read');
    if (!snapshot) return;
    await window.inventory.loadScript('./vendor/fflate.min.js');
    const copy = structuredClone(snapshot.db);
    const files = {};
    for (const product of copy.products) {
      if (!product.photo?.startsWith('data:image/jpeg;base64,')) continue;
      const filename = product.folder + '/' + product.id + '.jpg';
      files['datos/productos/'+filename] = Uint8Array.from(atob(product.photo.split(',')[1]), c=>c.charCodeAt(0));
      product.photo = '/fotos/'+filename;
    }
    files['datos/inventario.json'] = fflate.strToU8(JSON.stringify(copy));
    const link = document.createElement('a');
    link.download = 'Respaldo-Andre-Boutique.zip';
    link.href = URL.createObjectURL(new Blob([fflate.zipSync(files)],{type:'application/zip'}));
    link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),10000);
  }

  async function logout() {
    await navigator.locks.request(scope,async () => {
      if ((await local('read'))?.pending.length) throw Error('Sincroniza los cambios antes de cerrar sesión.');
      await local('clear');
      sessionStorage.removeItem('almacen-venta-en-curso');
      localStorage.setItem(scope+'-logout',String(Date.now()));
      location.reload();
    });
  }
  window.cloud = {api,ready:()=>Boolean(session),status,backup,logout};
  window.addEventListener('storage',event=>{if(event.key===scope+'-logout') location.reload();});
  window.addEventListener('online',()=>{lastCheck=0;window.inventory.refresh();});
  window.addEventListener('offline',()=>{connected=false;if(session) updateBanner();});
  window.addEventListener('load',async () => {
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(()=>{});
    session = await local('read');
    if (session) unlock();
  });
})();
