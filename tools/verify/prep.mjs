// 備貨頁：照平常流程走一遍，再故意弄壞。
// 用法：node tools/verify/prep.mjs
import { open, report } from './env.mjs';
const r = report(), t = await open('prep.html'), p = t.page;
const W = (n = 350) => p.waitForTimeout(n);
const btn = s => p.locator(`button:has-text("${s}"):visible`).first();
const orders = c => p.evaluate(c => prep.orders.filter(o => o.customer === c).map(o => PREP.lines(o).map(l => ({ 品名: l.name, 顏色: l.color, 搬: l.picked, 單上: l.qty }))), c);
const line = async (i = 0) => (await orders('測試客戶A'))[0]?.[i];

// ---- 正常流程＋連點 ----
await p.click('#fab'); await p.selectOption('#no-customer', '測試客戶A');
await btn('建立並加品項').dblclick(); await W(500);
r.check('建單按鈕連點兩下，只建一張', (await orders('測試客戶A')).length === 1, await orders('測試客戶A'));
await p.evaluate(() => { openAddItem(); pickProduct('p1'); });
await p.locator('.add-qty').nth(0).fill('10'); await p.locator('.add-qty').nth(1).fill('4');
await btn('加入這張單').dblclick(); await W(500);
let o = (await orders('測試客戶A'))[0];
r.check('加品項連點兩下，件數不加倍', o.length === 2 && o[0].單上 === 10 && o[1].單上 === 4, o);

// ---- 加品項：奇怪的件數 ----
for (const v of ['0', '-5', '1.5', '1e2']) {
    const before = (await orders('測試客戶A'))[0].length;
    await p.evaluate(() => { closeModal(); openAddItem(); pickProduct('p2'); }); await W(150);
    await p.locator('.add-qty').first().click(); await p.keyboard.type(v);
    await btn('加入這張單').click(); await W();
    o = (await orders('測試客戶A'))[0];
    r.check(`加品項件數打「${v}」要擋下`, o.length === before, o.slice(before));
    if (o.length > before) { await p.evaluate(() => { const l = PREP.lines(cur()).pop(); api.removeLine(detailId, l.id); }); await W(); }
}
await p.evaluate(() => closeModal());

// ---- 改單上件數 ----
const qtyBox = () => p.locator('#tab-detail input[type=number]').first();
const edit = async v => { await qtyBox().click(); await qtyBox().fill(''); await p.keyboard.type(v); await qtyBox().blur(); await W(); };
await edit('12'); r.check('改件數成 12', (await line()).單上 === 12, await line());
await edit('2.5'); r.check('改件數打「2.5」要擋下', (await line()).單上 === 12, await line());
await edit('12'); await edit('-3');
r.check('改件數打「-3」要擋下', (await line()).單上 === 12, await line());
r.check('擋下後，畫面要變回原本的件數', await qtyBox().inputValue() === '12', '畫面顯示 ' + await qtyBox().inputValue());
await edit('10'); await btn('編輯完成').click(); await W();

// ---- 點貨 ----
const minus = p.locator('.pick-btn').first();
const pick = async v => {
    await p.locator('.cnt').first().click(); await W(150); await p.fill('#pick-input', v);
    await p.locator('#pick-dlg button:has-text("確定")').click(); await W();
    await p.evaluate(() => document.getElementById('pick-dlg').close());
};
for (const v of ['-1', '2.5', 'abc']) { await pick(v); r.check(`點貨打「${v}」要擋下`, (await line()).搬 === 0, await line()); }
await minus.click(); await W(); r.check('0 件再按減，不會變負數', (await line()).搬 === 0, await line());
await pick('1'); for (let i = 0; i < 3; i++) { await minus.click(); await W(80); } await W();
r.check('剩 1 件連按減三下，不會變負數', (await line()).搬 === 0, await line());
await pick('11'); r.check('搬超過單上件數，有標紅', await p.locator('.line.over').count() === 1, await line());
await t.shot('prep-點貨');

// ---- 做到一半關掉重開 ----
await p.reload(); await W(2500);
r.check('關掉重開，資料還在', (await line())?.搬 === 11, await line());

// ---- 貼上整張單 ----
const paste = async (d, row, dbl) => {
    await p.evaluate(() => { switchTab('list'); openNewOrder(); openImport(); });
    await p.fill('#imp-text', `客戶：測試客戶B\n出貨日期：${d}\nTEST-001 | 測試花盆5吋 | ${row}`); await W(150);
    const b = p.locator('#imp-btn'), off = await b.isDisabled();
    if (!off) dbl ? await b.dblclick() : await b.click();
    await W(500); return off;
};
const d = await p.evaluate(() => ['', 1, 2, 3, 4].map(n => todayLocal(n || 0).replace(/-/g, '/')));
await paste(d[1], '磚紅 5、黑色 3', true);
o = await orders('測試客戶B'); r.check('匯入連點兩下，只匯一次', o.length === 1 && o[0][0].單上 === 5, o);
for (const v of ['-5', '1.5', '0', '兩件']) r.check(`匯入件數寫「${v}」要擋下`, await paste(d[2], '磚紅 ' + v), (await orders('測試客戶B')).flat().filter(l => !['磚紅', '黑色'].includes(l.顏色)).pop());
r.check('日期寫 2/30 要擋下', await paste('2/30', '磚紅 1'), '');
await p.evaluate(() => { switchTab('list'); openNewOrder(); openImport(); });
await p.fill('#imp-text', '客戶：<img src=x onerror=window.HACK=1>\nTEST-001 | 測試花盆5吋 | 磚紅 1'); await W(150);
await p.click('#imp-btn'); await W(500); await p.evaluate(() => switchTab('list')); await W();
r.check('客戶名稱塞程式碼，不會被執行', !await p.evaluate(() => window.HACK), '被執行了');
await t.shot('prep-列表');

r.check('過程中沒有程式錯誤', !t.errors.length, t.errors);
r.done(); await t.close();
