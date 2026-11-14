const LIMITS = { rom: [192, 33554432], save: [512, 131088], health: [1, 1024] };
const HINT = 'emerald:admin:active'; // Boolean UI hint only; never a credential.

async function binary(response, kind) {
  const [min, max] = LIMITS[kind];
  const length = response.headers.get('content-length');
  if (length !== null && (!/^\d+$/.test(length) || Number(length) < min || Number(length) > max)) throw new Error('Tamaño de archivo de prueba no permitido.');
  if (!response.body) throw new Error('Archivo de prueba no disponible.');
  const reader = response.body.getReader(), chunks = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > max) throw new Error('Archivo de prueba demasiado grande.');
      chunks.push(value);
    }
    if (size < min) throw new Error('Archivo de prueba incompleto.');
    if (length !== null && size !== Number(length)) throw new Error('La descarga privada está incompleta. Vuelve a intentar sin reemplazar tu partida.');
    if (kind === 'save' && ![512, 8192, 32768, 65536, 131072].some(n => size === n || size === n + 16)) throw new Error('La plantilla .sav no tiene un tamaño válido.');
    return new File(chunks, kind === 'rom' ? 'prueba-privada.gba' : kind === 'save' ? 'prueba-privada.sav' : 'diagnostico.txt');
  } catch (error) { await reader.cancel().catch(() => {}); throw error; }
  finally { reader.releaseLock(); }
}

/** Auth and private downloads only. Main reuses the existing emulator/save loader. */
export function createAdminTest({ loadFiles, inspectRom, canLoad, onOpen, onGesture }) {
  const dialog = document.querySelector('#admin-panel');
  const status = document.querySelector('#admin-status');
  const login = document.querySelector('#admin-login');
  const password = document.querySelector('#admin-password');
  const load = document.querySelector('#admin-load');
  const logout = document.querySelector('#admin-logout');
  const health = document.querySelector('#admin-health');
  const choice = document.querySelector('#admin-save-choice');
  const confirmation = document.querySelector('#admin-replace-confirmation');
  const consent = document.querySelector('#admin-replace-consent');
  const continueButton = document.querySelector('#admin-continue');
  const templateButton = document.querySelector('#admin-template');
  const replaceButton = document.querySelector('#admin-replace');
  let session = null, pending = false, controller = null, expiry, selection = null;
  const hint = value => { try { if (value) sessionStorage.setItem(HINT, '1'); else sessionStorage.removeItem(HINT); } catch { /* Optional tab UI hint. */ } };
  function authenticated(value) {
    session = value;
    if (!value) resetChoice();
    hint(Boolean(value)); clearTimeout(expiry);
    if (value) expiry = setTimeout(() => { authenticated(null); status.textContent = 'La sesión ha caducado. Vuelve a entrar.'; }, Math.max(0, value.expiresAt - Date.now()));
    update();
  }
  function update() {
    login.hidden = Boolean(session);
    load.hidden = !session || Boolean(selection);
    logout.hidden = !session;
    health.hidden = !session?.preview;
    for (const button of dialog.querySelectorAll('button')) button.disabled = pending;
    load.disabled = pending || !session?.files?.rom || !canLoad();
    choice.hidden = !selection;
    continueButton.disabled = pending || !canLoad();
    templateButton.disabled = pending || !session?.files?.save || !canLoad();
    replaceButton.disabled = pending || !consent.checked || !session?.files?.save || !canLoad();
  }
  function resetChoice() {
    selection = null; consent.checked = false; confirmation.hidden = true;
  }
  function missingFiles() {
    const missing = [];
    if (!session?.files?.rom) missing.push('la ROM de prueba');
    if (!session?.files?.save) missing.push('la plantilla .sav');
    return missing.length ? `Sesión activa. ${missing.length > 1 ? 'Faltan' : 'Falta'} ${missing.join(' y ')} en el almacén privado de este entorno. Autenticarse no sube archivos.` : '';
  }
  async function request(path, options = {}) {
    const response = await fetch(`/api/admin/${path}`, { credentials: 'same-origin', cache: 'no-store', redirect: 'error',
      ...options, signal: controller.signal,
      headers: { 'X-Emerald-Admin': '1', ...(session ? { 'X-CSRF-Token': session.csrf } : {}), ...options.headers } });
    if (!response.ok) {
      if (response.status === 401 || response.status === 404 && ['session', 'login'].includes(path)) authenticated(null);
      const resource = { rom: 'ROM de prueba', save: 'plantilla .sav', health: 'diagnóstico' }[path];
      const messages = {
        401: 'La contraseña no es válida o la sesión ha caducado. Vuelve a entrar.',
        403: 'La solicitud privada fue rechazada. Vuelve a autenticarte desde este mismo sitio.',
        404: resource ? `Falta ${resource} en el almacén privado de este entorno.` : 'Admin Test no está habilitado o su configuración de entorno no es válida.',
        429: 'Espera un minuto antes de volver a intentar.',
        503: 'No se pudo consultar el almacén privado. Comprueba su configuración o intenta de nuevo.',
      };
      const error = new Error(messages[response.status] ?? `No se pudo completar la descarga privada (HTTP ${response.status}).`);
      error.status = response.status; throw error;
    }
    return response;
  }
  async function run(action) {
    if (pending) return;
    pending = true; controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 120000);
    update();
    try { await action(); }
    catch (error) { status.textContent = error.name === 'AbortError' ? 'La operación ha terminado por tiempo de espera.' : error.message; controller.abort(); }
    finally { clearTimeout(timer); pending = false; password.value = ''; update(); }
  }
  async function state() {
    const value = await (await request('session')).json();
    authenticated(value);
    status.textContent = missingFiles() || 'Sesión administrativa activa.';
    update();
  }
  async function loadPrivate() {
    resetChoice();
    if (!session?.files?.rom) { status.textContent = missingFiles(); return; }
    if (!canLoad()) throw new Error('Desconecta el cable y termina la operación actual antes de cargar la prueba.');
    status.textContent = 'Preparando prueba privada…';
    const rom = await binary(await request('rom'), 'rom');
    const current = await inspectRom(rom);
    if (current.local) {
      selection = { rom };
      status.textContent = missingFiles() || 'Hay una partida local. Elige continuarla o usar la plantilla con un respaldo previo.';
      return;
    }
    if (!session.files.save) { status.textContent = missingFiles(); return; }
    await finishLoad(rom, 'initial');
  }
  async function finishLoad(rom, mode) {
    if (!canLoad()) throw new Error('Desconecta el cable antes de cargar una partida.');
    const save = mode === 'continue' ? null : await binary(await request('save'), 'save');
    status.textContent = await loadFiles({ rom, save, mode });
    resetChoice(); dialog.close();
  }
  login.addEventListener('submit', event => {
    event.preventDefault();
    onGesture();
    void run(async () => {
      const body = JSON.stringify({ password: password.value }); password.value = '';
      await request('login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
      await state(); await loadPrivate();
    });
  });
  logout.addEventListener('click', () => void run(async () => {
    await request('logout', { method: 'POST' }); authenticated(null); status.textContent = 'Sesión cerrada y revocada.';
  }));
  load.addEventListener('click', () => { onGesture(); void run(async () => { await state(); await loadPrivate(); }); });
  continueButton.addEventListener('click', () => {
    if (!selection) return;
    onGesture(); void run(() => finishLoad(selection.rom, 'continue'));
  });
  templateButton.addEventListener('click', () => { confirmation.hidden = false; consent.checked = false; update(); });
  consent.addEventListener('change', update);
  replaceButton.addEventListener('click', () => {
    if (!selection || !consent.checked) return;
    onGesture(); void run(() => finishLoad(selection.rom, 'template'));
  });
  health.addEventListener('click', () => void run(async () => {
    const file = await binary(await request('health'), 'health'); status.textContent = await file.text();
  }));
  dialog.addEventListener('cancel', event => { if (pending) event.preventDefault(); });
  dialog.addEventListener('close', () => { password.value = ''; resetChoice(); });
  function open() {
    onOpen();
    if (!dialog.open) dialog.showModal();
    update();
    if (session) void run(state);
    else password.focus();
  }
  document.querySelector('#admin-open').addEventListener('click', open);
  // Reload in a tab that explicitly authenticated can restore its HttpOnly
  // session. The hint grants no access; the server revalidates every request.
  try {
    if (sessionStorage.getItem(HINT) === '1') {
      open(); void run(async () => { await state(); await loadPrivate(); });
    }
  } catch { /* Session storage may be disabled. Manual login remains available. */ }
  return { open, refresh: () => { if (dialog.open) update(); } };
}
