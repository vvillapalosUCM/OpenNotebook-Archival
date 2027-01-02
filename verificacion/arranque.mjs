// Prueba temporal: recorre la aplicación ya arrancada con Chrome (CDP), sin dependencias.
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
const WEB = 'http://127.0.0.1:8502', API = 'http://127.0.0.1:5055', CLAVE = process.env.CLAVE
const fallos = [], espera = (ms) => new Promise((r) => setTimeout(r, ms))
const ok = (c, n, d = '') => { console.log(`${c ? 'OK   ' : 'FALLO'} ${n}${d ? ' · ' + d : ''}`); if (!c) fallos.push(n) }
mkdirSync('capturas', { recursive: true })
const api = async (m, r, b) => { const x = await fetch(API + r, { method: m, headers: { Authorization: `Bearer ${CLAVE}`, 'Content-Type': 'application/json' }, body: b && JSON.stringify(b) }); let j = null; try { j = await x.json() } catch {} return { s: x.status, j } }
if (process.env.MODO === 'rechazo') {
  ok((await fetch(API + '/health')).status === 200, 'La API arranca y responde en /health')
  const r = await api('GET', '/api/notebooks'); ok(r.s === 503, 'No da acceso a los datos', `HTTP ${r.s} ${r.j?.detail}`)
  const c = spawn('google-chrome', ['--headless=new', '--no-sandbox', '--disable-gpu', '--remote-debugging-port=9333', '--user-data-dir=/tmp/perfil', 'about:blank'], { stdio: 'ignore' })
  for (let i = 0; i < 40; i++) { try { await fetch('http://127.0.0.1:9333/json/version'); break } catch { await espera(500) } }
  const w = new WebSocket((await (await fetch('http://127.0.0.1:9333/json/new?' + encodeURIComponent(WEB + '/login'), { method: 'PUT' })).json()).webSocketDebuggerUrl); await new Promise((r) => (w.onopen = r))
  let n = 0; const pd = new Map(); w.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id) { pd.get(m.id)?.(m.result); pd.delete(m.id) } }
  const js = (expression) => new Promise((r) => { pd.set(++n, (x) => r(x?.result?.value)); w.send(JSON.stringify({ id: n, method: 'Runtime.evaluate', params: { expression, returnByValue: true } })) })
  for (let i = 0; i < 50 && !(await js("!!document.querySelector('input[type=password]')")); i++) await espera(500)
  await js("document.querySelector('input[type=password]').focus()"); await new Promise((r) => { pd.set(++n, r); w.send(JSON.stringify({ id: n, method: 'Input.insertText', params: { text: CLAVE } })) })
  await espera(300); await js("document.querySelector('button[type=submit]').click()"); await espera(3000)
  const txt = (await js('document.body.innerText')) || ''
  ok(txt.includes('OPEN_NOTEBOOK_PASSWORD is an example'), 'La pantalla de acceso explica el motivo', (txt.match(/.*OPEN_NOTEBOOK_PASSWORD.*/) || ['sin mensaje'])[0])
  c.kill(); console.log(fallos.length ? 'RESULTADO: con fallos' : 'RESULTADO: todo correcto'); process.exit(fallos.length ? 1 : 0)
}
if (process.env.PREVIO) ok(((await api('GET', '/api/notebooks')).j || []).some((x) => x.name === 'Cuaderno de prueba'), 'Conserva el cuaderno creado antes de actualizar')
// --- API
ok((await fetch(API + '/api/notebooks')).status === 401, 'API rechaza sin contraseña')
const cu = await api('POST', '/api/notebooks', { name: 'Cuaderno de prueba', description: 'Arranque' })
ok(cu.s === 200 && cu.j?.id, 'API crea cuaderno', `HTTP ${cu.s}`)
const no = await api('POST', '/api/notes', { title: 'Nota', content: 'Texto de la nota', notebook_id: cu.j?.id })
ok(no.s === 200, 'API crea nota', `HTTP ${no.s}`)
const fu = await api('POST', '/api/sources/json', { type: 'text', title: 'Fuente de prueba', content: 'Expediente municipal de 1923. Padrón de habitantes.', notebooks: [cu.j?.id], embed: false, async_processing: true })
ok(fu.s === 200 && fu.j?.id, 'API acepta fuente', `HTTP ${fu.s}`)
let est = null
for (let i = 0; i < 30 && fu.j?.id; i++) { est = (await api('GET', `/api/sources/${fu.j.id}/status`)).j?.status; if (['completed', 'failed'].includes(est)) break; await espera(2000) }
ok(est === 'completed', 'El worker procesa la fuente', `estado ${est}`)
const le = await api('GET', `/api/sources/${fu.j?.id}`)
ok((le.j?.full_text || '').includes('1923'), 'La fuente conserva su texto')
ok((await api('GET', '/api/transformations')).s === 200, 'API lista transformaciones')
// --- Navegador
const ch = spawn('google-chrome', ['--headless=new', '--no-sandbox', '--disable-gpu', '--window-size=1366,900', '--remote-debugging-port=9333', '--user-data-dir=/tmp/perfil', 'about:blank'], { stdio: 'ignore' })
for (let i = 0; i < 40; i++) { try { await fetch('http://127.0.0.1:9333/json/version'); break } catch { await espera(500) } }
const IDIOMAS = { 'es-ES': ['Introduce tu contraseña', 'Cuadernos'], 'en-US': ['Enter your password', 'Notebooks'], 'fr-FR': ['Entrez votre mot de passe', null] }
for (const [idioma, [txtLogin, txtMenu]] of Object.entries(IDIOMAS)) {
  const nav = await (await fetch('http://127.0.0.1:9333/json/version')).json()
  const ws = new WebSocket(nav.webSocketDebuggerUrl); await new Promise((r) => (ws.onopen = r))
  let n = 0; const pend = new Map(), errores = []
  ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id) { pend.get(m.id)?.(m.result ?? { error: m.error }); pend.delete(m.id) }
    if (m.method === 'Runtime.exceptionThrown') errores.push('excepción: ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text).slice(0, 300))
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errores.push('consola: ' + m.params.args.map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 300))
    if (m.method === 'Network.responseReceived' && m.params.response.status >= 400) errores.push(`HTTP ${m.params.response.status} ${new URL(m.params.response.url).pathname}`) }
  const env = (method, params = {}, sessionId) => new Promise((r) => { pend.set(++n, r); ws.send(JSON.stringify({ id: n, method, params, sessionId })) })
  const { browserContextId } = await env('Target.createBrowserContext')
  const { targetId } = await env('Target.createTarget', { url: 'about:blank', browserContextId })
  const { sessionId: S } = await env('Target.attachToTarget', { targetId, flatten: true })
  for (const d of ['Page', 'Runtime', 'Network']) await env(d + '.enable', {}, S)
  await env('Network.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (X11; Linux x86_64) Chrome/140 prueba', acceptLanguage: idioma }, S)
  const js = async (e) => (await env('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true }, S)).result?.value
  const ver = async (t, seg = 25) => { for (let i = 0; i < seg * 2; i++) { if ((await js('document.body?.innerText || ""') || '').includes(t)) return true; await espera(500) } return false }
  const foto = async (f) => { const r = await env('Page.captureScreenshot', { format: 'png' }, S); if (r.data) writeFileSync(`capturas/${f}.png`, Buffer.from(r.data, 'base64')) }
  await env('Page.navigate', { url: WEB + '/login' }, S)
  ok(await ver(txtLogin), `[${idioma}] pantalla de acceso en su idioma`); await foto(`${idioma}-acceso`)
  const est = await js(`(()=>{const b=document.querySelector('button[type=submit]');if(!b)return null;const c=getComputedStyle(b);return {fondo:c.backgroundColor,radio:c.borderRadius,alto:b.offsetHeight,hojas:document.styleSheets.length}})()`)
  ok(est && est.radio !== '0px' && est.alto > 24 && est.fondo !== 'rgb(239, 239, 239)', `[${idioma}] estilos aplicados`, JSON.stringify(est))
  await js(`document.querySelector('input[type=password]')?.focus()`)
  await env('Input.insertText', { text: CLAVE }, S); await espera(300)
  await js(`document.querySelector('button[type=submit]')?.click()`)
  ok(await ver('Cuaderno de prueba', 40), `[${idioma}] entra y ve el cuaderno creado`)
  if (txtMenu) ok(await ver(txtMenu, 5), `[${idioma}] menú traducido`)
  await foto(`${idioma}-cuadernos`)
  const rutas = idioma === 'es-ES' ? ['/notebooks/' + encodeURIComponent(cu.j?.id), '/sources', '/sources/' + encodeURIComponent(fu.j?.id), '/search', '/transformations', '/settings', '/settings/api-keys', '/advanced'] : ['/settings']
  for (const r of rutas) {
    await env('Page.navigate', { url: WEB + r }, S); await espera(3500)
    const t = (await js('document.body?.innerText || ""')) || ''
    ok(t.length > 80 && !/Application error|Internal Server Error|This page could not be found/i.test(t), `[${idioma}] abre ${r.replace(/(%3A|:).*/, '/…')}`, `${t.length} caracteres`)
    await foto(`${idioma}${r.replace(/%3A.*|:.*/, '').replaceAll('/', '-')}`)
  }
  const claves = await js(`(document.body.innerText.match(/\\b(common|auth|navigation|settings|notebooks|sources)\\.[a-z]+[A-Za-z]+\\b/g)||[]).join(',')`)
  ok(!claves, `[${idioma}] sin claves de traducción sin resolver`, claves)
  console.log(`      [${idioma}] errores del navegador: ${errores.length}`); [...new Set(errores)].slice(0, 15).forEach((e) => console.log('        - ' + e.replaceAll('\n', ' ')))
  await env('Target.disposeBrowserContext', { browserContextId }); ws.close()
}
ch.kill()
console.log(fallos.length ? `\nRESULTADO: ${fallos.length} fallos` : '\nRESULTADO: todo correcto'); process.exit(fallos.length ? 1 : 0)
