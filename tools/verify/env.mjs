// 隔離測試環境：用真的瀏覽器開本機的網頁，但資料庫換成假專案＋斷網，寫入只留在這次開的瀏覽器裡。
// 不改任何網頁檔。沒列在下面的網址一律擋掉，所以碰不到正式的 Firestore。
// 需要的套件裝在系統暫存資料夾，不放進 repo。
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, extname, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const WORK = join(tmpdir(), 'injection-verify');
export const SHOTS = join(WORK, 'shots');
const NM = join(WORK, 'node_modules');
export const PAGES = ['index.html', 'prep.html', 'inventory.html', 'delivery.html', 'cost.html'];

mkdirSync(SHOTS, { recursive: true });
if (!existsSync(join(NM, 'playwright')) || !existsSync(join(NM, 'firebase')) || !existsSync(join(NM, 'tailwindcss'))) {
    console.log('第一次使用，安裝測試套件到暫存資料夾…');
    writeFileSync(join(WORK, 'package.json'), '{"private":true}');
    execSync('npm i --no-audit --no-fund firebase@9.22.1 tailwindcss@3 @fortawesome/fontawesome-free@6.4.0 playwright@1',
        { cwd: WORK, stdio: ['ignore', 'ignore', 'inherit'], env: { ...process.env, PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD: '1' } });
}
const { chromium } = createRequire(join(WORK, 'package.json'))('playwright');

// Tailwind CDN 的替身：依目前網頁內容產生樣式
writeFileSync(join(WORK, 'base.css'), '@tailwind base;@tailwind components;@tailwind utilities;');
writeFileSync(join(WORK, 'tailwind.config.cjs'), `module.exports={content:${JSON.stringify(PAGES.map(f => join(REPO, f).replace(/\\/g, '/')))}}`);
execSync('npx tailwindcss -c tailwind.config.cjs -i base.css -o tw.css', { cwd: WORK, stdio: 'ignore' });

// 假資料。名稱一律用「測試」開頭，不可放真的客戶或產品
const seedFor = (role) => ({
    'members/test@example.com': { name: '測試員', role },
    'prepMeta/colors': { list: ['磚紅', '黑色', '白色'] },
    'prepCustomers/c1': { name: '測試客戶A' },
    'prepCustomers/c2': { name: '測試客戶B' },
    'products/p1': { code: 'TEST-001', shipCode: 'TEST-001', name: '測試花盆5吋', colors: ['磚紅', '黑色'], cycleTime: 30, cavities: 2, partWeight: 50, runnerWeight: 3, material: 'PP' },
    'products/p2': { code: 'TEST-002', shipCode: 'TEST-002', name: '測試水盤', colors: [], cycleTime: 999, cavities: 1, partWeight: 1, runnerWeight: 0, material: '未填' }
});

const FS_URL = 'https://www.gstatic.com/firebasejs/9.22.1/firebase-firestore.js?real';
const fsShim = (seed) => `
export * from '${FS_URL}';
import * as R from '${FS_URL}';
const seed = ${JSON.stringify(seed)};
// 斷網時寫入不會有伺服器回覆，這裡在本機寫好後就當成完成
const local = p => { p.catch(e => console.error('寫入失敗 ' + e.message)); return new Promise(r => setTimeout(r, 30)); };
export const setDoc = (...a) => local(R.setDoc(...a));
export const updateDoc = (...a) => local(R.updateDoc(...a));
export const deleteDoc = (...a) => local(R.deleteDoc(...a));
export const writeBatch = db => { const b = R.writeBatch(db), c = b.commit.bind(b); b.commit = () => local(c()); return b; };
let ready; window.__ready = new Promise(r => ready = r);
export const enableIndexedDbPersistence = async db => {
    await R.enableIndexedDbPersistence(db);
    await R.disableNetwork(db);
    if (!localStorage.__seeded) { for (const [k, v] of Object.entries(seed)) R.setDoc(R.doc(db, k), v); localStorage.__seeded = 1; }
    await new Promise(r => setTimeout(r, 200));
    ready();
};`;
const authShim = `
const u = { email: 'test@example.com', displayName: '測試員', emailVerified: true };
const ok = async () => ({ user: u });
export const getAuth = () => ({ currentUser: u });
export const onAuthStateChanged = (a, cb) => { window.__ready.then(() => cb(u)); return () => {}; };
export { ok as signInWithEmailAndPassword, ok as createUserWithEmailAndPassword, ok as signOut, ok as sendEmailVerification, ok as sendPasswordResetEmail, ok as updateProfile };`;

async function launch() {
    const tries = [process.env.CHROME_PATH && { executablePath: process.env.CHROME_PATH },
        existsSync('/usr/bin/google-chrome') && { executablePath: '/usr/bin/google-chrome' },
        { channel: 'chrome' }, { channel: 'msedge' }, {}].filter(Boolean);
    for (const o of tries) { try { return await chromium.launch(o); } catch { /* 換下一個 */ } }
    throw new Error('找不到 Chrome 或 Edge。請安裝，或用 CHROME_PATH 指定位置。');
}

// 開一頁。role：admin 管理者／editor 技術員／operator 作業員
export async function open(file, { role = 'admin' } = {}) {
    const browser = await launch();
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, timezoneId: 'Asia/Taipei', locale: 'zh-TW' });
    const errors = [], blocked = new Set(), dialogs = [];
    const MIME = { '.html': 'text/html; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.js': 'text/javascript' };
    const cors = { 'access-control-allow-origin': '*' };
    await ctx.route('**/*', async route => {
        const u = new URL(route.request().url());
        const js = body => route.fulfill({ body, contentType: 'text/javascript', headers: cors });
        if (u.hostname === 'test.local') {
            const f = join(REPO, decodeURIComponent(u.pathname));
            if (!existsSync(f)) return route.fulfill({ status: 404, body: '' });
            let body = readFileSync(f);
            if (extname(f) === '.html') {
                body = String(body).replace(/projectId:\s*"[^"]+"/g, 'projectId: "demo-test"').replace(/apiKey:\s*"[^"]+"/g, 'apiKey: "demo"');
                if (/projectId:\s*["']sunghsing/.test(body)) { errors.push('仍指向正式專案，已停止'); return route.abort(); }
            }
            return route.fulfill({ body, contentType: MIME[extname(f)] || 'application/octet-stream' });
        }
        if (u.hostname === 'www.gstatic.com' && u.pathname.startsWith('/firebasejs/')) {
            if (u.pathname.endsWith('/firebase-auth.js')) return js(authShim);
            if (u.pathname.endsWith('/firebase-firestore.js') && u.search !== '?real') return js(fsShim(seedFor(role)));
            return js(readFileSync(join(NM, 'firebase', u.pathname.split('/').pop())));
        }
        if (u.hostname === 'cdn.tailwindcss.com') return js(`{const s=document.createElement('style');s.textContent=${JSON.stringify(readFileSync(join(WORK, 'tw.css'), 'utf8'))};document.head.appendChild(s);window.tailwind={};}`);
        if (u.pathname.includes('/font-awesome/')) {
            const f = join(NM, '@fortawesome/fontawesome-free', u.pathname.split('/6.4.0/')[1] || '');
            if (extname(f) && existsSync(f)) return route.fulfill({ body: readFileSync(f), contentType: extname(f) === '.css' ? 'text/css' : 'font/woff2', headers: cors });
        }
        blocked.add(u.hostname);
        return route.abort();
    });
    const page = await ctx.newPage();
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error' && !/ERR_FAILED/.test(m.text())) errors.push(m.text()); });
    page.on('dialog', d => { dialogs.push(d.message()); d.accept(); });
    await page.goto('https://test.local/' + file);
    await page.waitForFunction(() => document.body.dataset.role, null, { timeout: 20000 }).catch(() => errors.push('20 秒內沒有登入成功'));
    await page.waitForTimeout(600);
    return { page, errors, blocked, dialogs, shot: n => page.screenshot({ path: join(SHOTS, n + '.png') }), close: () => browser.close() };
}

// 記錄結果：✓ 通過、✗ 沒過。最後 done() 會印總數，有 ✗ 就以錯誤結束
export function report() {
    let ok = 0, bad = 0;
    return {
        check(name, pass, got) { pass ? ok++ : bad++; console.log(`${pass ? '✓' : '✗'} ${name}${pass ? '' : `\n    實際：${typeof got === 'string' ? got : JSON.stringify(got)}`}`); },
        done() { console.log(`\n通過 ${ok}、沒過 ${bad}。截圖：${SHOTS}`); process.exitCode = bad ? 1 : 0; }
    };
}
