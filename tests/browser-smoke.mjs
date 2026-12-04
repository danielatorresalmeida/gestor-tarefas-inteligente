// Real Chrome smoke test using the built-in Node 22 WebSocket and DevTools.
// No npm dependencies, external API calls, or production/local user data.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';

const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'task-browser-'));
const files = new Map([
  ['/index.html', ['index.html', 'text/html']],
  ['/css/style.css', ['css/style.css', 'text/css']],
  ['/js/task-storage.js', ['js/task-storage.js', 'text/javascript']],
  ['/js/script.js', ['js/script.js', 'text/javascript']],
]);
const server = http.createServer(async (req, res) => {
  const item = files.get(new URL(req.url, 'http://localhost').pathname);
  if (!item) { res.writeHead(404).end(); return; }
  try {
    res.writeHead(200, { 'Content-Type': item[1] + '; charset=utf-8' });
    res.end(await fs.readFile(item[0]));
  } catch { res.end(); }
});
let chrome, socket;
const wait = async (probe, label) => {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    try { const result = await probe(); if (result) return result; } catch {}
    await sleep(100);
  }
  throw Error('Timed out: ' + label);
};
try {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  chrome = spawn(process.env.CHROME_BIN || 'google-chrome', [
    '--headless=new','--no-sandbox','--disable-dev-shm-usage','--disable-gpu',
    '--disable-background-networking','--no-first-run','--no-default-browser-check',
    '--remote-debugging-port=0','--user-data-dir=' + profile,'about:blank'
  ], {stdio: 'ignore'});
  chrome.on('error', () => {});
  const port = await wait(async () => (await fs.readFile(path.join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0], 'Chrome debugging port');
  const page = await wait(async () => (await (await fetch('http://127.0.0.1:' + port + '/json/list')).json()).find(x => x.type === 'page'), 'Chrome page target');
  socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, {once:true});
    socket.addEventListener('error', reject, {once:true});
  });
  let id = 0;
  const pending = new Map();
  socket.addEventListener('message', event => {
    const data = JSON.parse(event.data), call = pending.get(data.id);
    if (!call) return;
    clearTimeout(call.timer); pending.delete(data.id);
    if (data.error) call.reject(Error(data.error.message)); else call.resolve(data.result);
  });
  const call = (method, params = {}) => new Promise((resolve,reject) => {
    const seq = ++id;
    const timer = setTimeout(() => { pending.delete(seq); reject(Error('CDP timeout: ' + method)); }, 10000);
    pending.set(seq,{resolve,reject,timer});
    socket.send(JSON.stringify({id:seq,method,params}));
  });
  const evaluate = async expression => {
    const result = await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  };
  await call('Page.enable');
  await call('Runtime.enable');
  await call('Page.addScriptToEvaluateOnNewDocument',{source:`
    window.fetch = async () => ({ok:true,json:async()=>({current:{temperature_2m:20,weather_code:0}})});
    window.confirm = () => true;
    if (location.search === '?quota') {
      const original = Storage.prototype.setItem;
      Storage.prototype.setItem = function(key, value) {
        if (key === 'tarefas') throw new DOMException('synthetic quota','QuotaExceededError');
        return original.call(this,key,value);
      };
    }
  `});
  const navigate = async query => {
    await call('Page.navigate',{url:base+'/index.html?'+query});
    await wait(() => evaluate(`location.search === '?'+${JSON.stringify(query)} && document.readyState === 'complete' && document.querySelector('#currentTime')?.textContent !== '--:--:--' && !!document.querySelector('#taskList li')`), query);
  };
  const exec = body => evaluate(`(() => {const $=s=>document.querySelector(s), text=s=>$(s).textContent, tasks=()=>JSON.parse(localStorage.getItem('tarefas')||'[]'); const check=(v,m)=>{if(!v)throw Error(m)}; const add=t=>{$('#taskInput').value=t;$('#taskForm').requestSubmit()}; const action=t=>[...document.querySelectorAll('.task-actions button')].find(b=>b.textContent===t).click(); ${body}; return true})()`);
  await navigate('normal');
  await exec(`
    $('#username').value='Synthetic tester'; $('#loginForm').requestSubmit();
    check(!$('#appSection').classList.contains('hidden'),'login');
    add('First fixture'); check(tasks().length===1 && text('#totalTasks')==='1','add');
    add(' first FIXTURE '); check(tasks().length===1 && text('#taskFeedback').includes('Já existe'),'duplicate');
    action('Editar'); $('#taskInput').value='Updated fixture'; $('#taskForm').requestSubmit();
    check(tasks()[0].titulo==='Updated fixture','edit');
    action('Concluir'); check(tasks()[0].concluida && text('#completedTasks')==='1','complete');
    $('[data-filter=active]').click(); check(!$('.task-title'),'active filter');
    $('[data-filter=completed]').click(); check(text('.task-title')==='Updated fixture' && $('[data-filter=completed]').getAttribute('aria-pressed')==='true','completed filter');
    $('#themeToggle').click(); check(document.body.classList.contains('dark'),'theme');
  `);
  await navigate('reload');
  await exec(`
    check(!$('#appSection').classList.contains('hidden'),'session persisted');
    check(document.body.classList.contains('dark'),'theme persisted');
    check(text('.task-title')==='Updated fixture' && tasks()[0].concluida,'tasks persisted');
    action('Reabrir'); check(!tasks()[0].concluida,'reopen');
    action('Eliminar'); check(tasks().length===0 && text('#totalTasks')==='0','delete');
    add('Saved fixture'); check(tasks().length===1,'seed for quota');
  `);
  await navigate('quota');
  await exec(`
    const old=localStorage.getItem('tarefas');
    add('Unsaved fixture');
    check(!$('#storageNotice').hidden && $('#taskInput').disabled,'quota warning and lock');
    check(localStorage.getItem('tarefas')===old,'previous data unchanged');
    check([...document.querySelectorAll('.task-actions button')].every(b=>b.disabled),'task mutations disabled');
  `);
  await navigate('prepare-corrupt');
  await exec(`localStorage.setItem('tarefas','{invalid-fixture')`);
  await navigate('corrupt');
  await exec(`
    check(!$('#storageNotice').hidden && $('#taskInput').disabled,'corrupt storage warning and lock');
    check(localStorage.getItem('tarefas')==='{invalid-fixture','corrupt data preserved');
    $('#logoutBtn').click();check(!$('#loginSection').classList.contains('hidden'),'logout');
  `);
  console.log('Chrome passed: CRUD, duplicate handling, filters, theme/session/task persistence, quota failure and corrupt storage preservation.');
} finally {
  socket?.close();
  if (chrome && chrome.exitCode === null) {
    const exited = once(chrome,'exit').catch(()=>{});
    chrome.kill('SIGTERM');
    await Promise.race([exited,sleep(3000)]);
    if(chrome.exitCode===null) chrome.kill('SIGKILL');
  }
  server.closeAllConnections();
  await new Promise(resolve=>server.close(resolve));
  await fs.rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:200});
}
