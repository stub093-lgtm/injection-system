// 五頁都打得開嗎：登入後進得了主畫面、沒有程式錯誤。
// 用法：node tools/verify/smoke.mjs
import { open, report, PAGES } from './env.mjs';
const r = report();
for (const f of PAGES) for (const role of ['admin', 'operator']) {
    const t = await open(f, { role });
    const inApp = await t.page.evaluate(() => !!document.getElementById('auth-screen')?.classList.contains('hidden'));
    await t.shot(`${f}-${role}`);
    r.check(`${f}（${role}）打得開、沒有程式錯誤`, inApp && !t.errors.length, { 進入主畫面: inApp, 錯誤: t.errors });
    await t.close();
}
r.done();
