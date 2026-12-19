import extensionConfig from '../extension.json' with { type: 'json' };

let isGenerating = false;
let lastCircuitConfig: any = null;

export function activate(status?: 'onStartupFinished', arg?: string): void {}

export function about(): void {
eda.sys_Dialog.showInformationMessage(
eda.sys_I18n.text('EasyEDA extension SDK v', undefined, undefined, extensionConfig.version),
eda.sys_I18n.text('About'),
);
}

const NET_TO_PIN_NAMES: Record<string, string[]> = {
'5V': ['VCC', 'VBUS', 'VIN', '5V', 'VCC5'],
'GND': ['GND', 'VSS', 'GROUND', 'AGND', 'DGND', 'VSSA'],
'3V3': ['V3', '3V3', 'VOUT', 'VDDA', 'VDD', 'VBAT'],
'D+': ['D+', 'DP', 'DP1', 'DP2', 'UD+'],
'D-': ['D-', 'DN', 'DN1', 'DN2', 'UD-'],
'CC1': ['CC1'], 'CC2': ['CC2'], 'TXD': ['TXD', 'TX'], 'RXD': ['RXD', 'RX'],
'BAT': ['BAT', 'BAT+'], 'CHRG': ['CHRG', 'CHRG#'], 'STDBY': ['STDBY', 'STDBY#'],
'PROG': ['PROG'], 'CE': ['CE', 'CE#'], 'TEMP': ['TEMP'],
'SW': ['SW', 'LX'], 'FB': ['FB'], 'EN': ['EN', 'EN#'],
'COMP': ['COMP'], 'FREQ': ['FREQ'], 'BST': ['BST'],
'OSC_IN': ['OSC_IN', 'PD0-OSC_IN', 'PD0', 'OSC1'],
'OSC_OUT': ['OSC_OUT', 'PD1-OSC_OUT', 'PD1', 'OSC2'],
'NRST': ['NRST', 'RST', 'RESET'],
'BOOT0': ['BOOT0'],
};

function normalizePinName(name: string): string {
return (name || '').toUpperCase().replace(/[^A-Z0-9+\-]/g, '');
}

// EDA API 返回的 Pin 对象优先通过 getState_* 读取；同时保留属性读取兜底，
// 避免访问 protected 字段导致类型检查失败或 SDK 升级后运行期失效。
function getPinNumber(pin: any): string {
try {
if (pin && typeof pin.getState_PinNumber === 'function') return String(pin.getState_PinNumber());
} catch (e) {}
return String(pin?.pinNumber ?? '');
}

function getPinName(pin: any): string {
try {
if (pin && typeof pin.getState_PinName === 'function') return String(pin.getState_PinName());
} catch (e) {}
return String(pin?.pinName ?? '');
}

function getPinX(pin: any): number {
try {
if (pin && typeof pin.getState_X === 'function') return Number(pin.getState_X());
} catch (e) {}
return Number(pin?.x ?? 0);
}

function getPinY(pin: any): number {
try {
if (pin && typeof pin.getState_Y === 'function') return Number(pin.getState_Y());
} catch (e) {}
return Number(pin?.y ?? 0);
}

function pinMatchesNet(pinName: string, netName: string): boolean {
const n = normalizePinName(pinName);
const u = netName.toUpperCase();
if (n === u) return true;
const aliases = NET_TO_PIN_NAMES[u] || [u];
for (const a of aliases) {
const na = normalizePinName(a);
if (n === na) return true;
if (na.length >= 3 && n.includes(na)) return true;
}
return false;
}

function isPassiveComponent(pins: any[]): boolean {
if (pins.length !== 2) return false;
return pins.every(p => /^\d+$/.test((p.pinName || '').trim()));
}

function isShellPin(n: string): boolean {
const x = normalizePinName(n);
return x === 'EH' || x === 'SHELL' || x === 'SHIELD' || x === 'MP' || x === 'MOUNT' || x === 'EP';
}

function isNoConnectPin(n: string): boolean {
const x = normalizePinName(n);
return x === 'SBU1' || x === 'SBU2' || x === 'SBU' || x === 'NC' || x === 'NC.';
}

function isGpioPin(name: string): boolean {
const n = (name || '').toUpperCase();
return /^P[A-Z]\d+/.test(n) || /^P[A-Z]-\w+/.test(n);
}

function isBootPin(name: string): boolean {
const n = normalizePinName(name);
return n === 'BOOT0' || n === 'BOOT1';
}

function isGndNet(n: string): boolean {
const x = n.toUpperCase();
return x === 'GND' || x === 'GROUND' || x === 'VSS' || x === 'VSSA';
}
function isPowerNet(n: string): boolean {
const x = n.toUpperCase();
return x === '5V' || x === 'VCC' || x === 'VIN' || x === 'VBUS' || x === 'VDD';
}
function is3V3Net(n: string): boolean {
const x = n.toUpperCase();
return x === '3V3' || x === 'VOUT' || x === 'V3' || x === 'VDDA';
}

async function safeAwait(fn: () => Promise<any>, errLog: string[]): Promise<boolean> {
try { const r = await fn(); return !!r; }
catch (e) { errLog.push(String(e).substring(0, 120)); return false; }
}

function sleep(ms: number): Promise<void> {
return new Promise(resolve => setTimeout(resolve, ms));
}

async function findComponentByLcsc(lcsc: string, log: string[]): Promise<any> {
try {
const r = await eda.lib_Device.searchByProperties(
{ supplierId: lcsc }, undefined, undefined, undefined, 5, 1
);
if (r && r.length > 0) return r[0];
} catch (e) {}

try {
const r = await eda.lib_Device.getByLcscIds([lcsc]);
if (r && r.length > 0) return r[0];
} catch (e) {}

try {
const r = await eda.lib_Device.search(lcsc, undefined, undefined, undefined, 10, 1);
if (r && r.length > 0) {
const exact = r.find((x: any) => (x.supplierId || x.lcsc || '') === lcsc);
if (exact) return exact;
}
} catch (e) {}

return null;
}

async function handleSearchComponent(keyword: string): Promise<any[]> {
try {
const results = await eda.lib_Device.search(keyword, undefined, undefined, undefined, 10, 1);
if (!results || results.length === 0) return [];
return results.slice(0, 10).map((r: any) => ({
name: r.name || '',
uuid: r.uuid || '',
libraryUuid: r.libraryUuid || '0819f05c4eef4c71ace90d822a990e87',
lcsc: r.supplierId || r.lcsc || '',
description: r.description || '',
manufacturer: r.manufacturer || '',
package: r.footprintName || '',
}));
} catch (e) {
console.error('搜索失败:', e);
return [];
}
}

async function handleGetPins(uuid: string, libraryUuid: string): Promise<any[]> {
let temp: any = null;
try {
temp = await eda.sch_PrimitiveComponent.create(
{
libraryUuid: libraryUuid || '0819f05c4eef4c71ace90d822a990e87',
uuid,
},
-9999, -9999, '', 0, false, false, false
);
if (!temp) return [];
const pins = await eda.sch_PrimitiveComponent.getAllPinsByPrimitiveId(
temp.getState_PrimitiveId()
);
await eda.sch_PrimitiveComponent.delete(temp.getState_PrimitiveId());
return (pins || []).map((p: any) => ({
pinNumber: getPinNumber(p),
pinName: getPinName(p),
pinType: (typeof p.getState_PinType === 'function' ? p.getState_PinType() : p.pinType) || '',
}));
} catch (e) {
if (temp) {
try { await eda.sch_PrimitiveComponent.delete(temp.getState_PrimitiveId()); } catch (e2) {}
}
return [];
}
}

interface LineSegment { net: string; x1: number; y1: number; x2: number; y2: number; wireIdx: number; }
interface OverlapInfo { net1: string; net2: string; sameNet: boolean; x1: number; y1: number; x2: number; y2: number; length: number; }

function segmentsOverlap(s1: LineSegment, s2: LineSegment) {
const s1Horiz = s1.y1 === s1.y2;
const s2Horiz = s2.y1 === s2.y2;
const s1Vert = s1.x1 === s1.x2;
const s2Vert = s2.x1 === s2.x2;

if (s1Horiz && s2Horiz) {
if (s1.y1 !== s2.y1) return null;
const a1 = Math.min(s1.x1, s1.x2), a2 = Math.max(s1.x1, s1.x2);
const b1 = Math.min(s2.x1, s2.x2), b2 = Math.max(s2.x1, s2.x2);
const start = Math.max(a1, b1), end = Math.min(a2, b2);
if (end > start) return { x1: start, y1: s1.y1, x2: end, y2: s1.y1, length: end - start };
return null;
}
if (s1Vert && s2Vert) {
if (s1.x1 !== s2.x1) return null;
const a1 = Math.min(s1.y1, s1.y2), a2 = Math.max(s1.y1, s1.y2);
const b1 = Math.min(s2.y1, s2.y2), b2 = Math.max(s2.y1, s2.y2);
const start = Math.max(a1, b1), end = Math.min(a2, b2);
if (end > start) return { x1: s1.x1, y1: start, x2: s1.x1, y2: end, length: end - start };
return null;
}
return null;
}

function getWireNet(wire: any): string {
try {
if (typeof wire?.getState_Net === 'function') {
const n = wire.getState_Net();
if (n) return String(n);
}
if (typeof wire?.getState_NetName === 'function') {
const n = wire.getState_NetName();
if (n) return String(n);
}
} catch (e) {}
return '未命名';
}

function getWirePointGroups(wire: any): number[][] {
let line: any = null;
try {
if (wire && typeof wire.getState_Line === 'function') line = wire.getState_Line();
} catch (e) {}
if (!line || !Array.isArray(line)) return [];
if (line.length > 0 && Array.isArray(line[0])) {
return line.filter((p: any) => Array.isArray(p) && p.length >= 4);
}
return line.length >= 4 ? [line] : [];
}

function extractWireSegments(wire: any, wireIdx: number): LineSegment[] {
const net = getWireNet(wire);
const segments: LineSegment[] = [];
for (const points of getWirePointGroups(wire)) {
for (let j = 0; j + 3 < points.length; j += 2) {
segments.push({
net,
x1: Number(points[j]),
y1: Number(points[j + 1]),
x2: Number(points[j + 2]),
y2: Number(points[j + 3]),
wireIdx,
});
}
}
return segments;
}

async function fetchAllWiresWithRetry(maxRetries: number = 5, delayMs: number = 600): Promise<{ wires: any[]; retries: number } | null> {
let gotResponse = false;
for (let i = 0; i < maxRetries; i++) {
try {
const wires = await eda.sch_PrimitiveWire.getAll();
if (Array.isArray(wires)) {
gotResponse = true;
if (wires.length > 0) return { wires, retries: i };
}
} catch (e) {}
if (i < maxRetries - 1) await sleep(delayMs);
}
// 区分“接口调用失败”和“画布确实没有走线”。
return gotResponse ? { wires: [], retries: maxRetries } : null;
}

function detectSignalShorts(netToPins: Record<string, any[]>, pinsByRef: Record<string, any[]>): string[] {
const lines: string[] = [];
let mcuRef: string | null = null;
for (const ref of Object.keys(pinsByRef)) {
const pins = pinsByRef[ref];
if (pins.length < 20) continue;
const hasGpio = pins.some(p => /^(IO\d+|GPIO\d+|PA\d+|PB\d+|PC\d+)$/i.test((p.pinName || '').trim()));
if (hasGpio) { mcuRef = ref; break; }
}
if (!mcuRef) {
lines.push('ℹ️ 未找到 MCU，跳过信号短路检测');
} else {
const gpioNetMap = new Map<string, any[]>();
let shortCount = 0;
for (const netName of Object.keys(netToPins)) {
const mcuGpios = netToPins[netName].filter(p => p.ref === mcuRef && /^(IO\d+|GPIO\d+|PA\d+|PB\d+|PC\d+)$/i.test((p.pinName || '').trim()));
if (mcuGpios.length >= 2) { gpioNetMap.set(netName, mcuGpios); shortCount++; }
}
if (shortCount === 0) lines.push(`✅ 无信号短路：MCU ${mcuRef} 的所有 GPIO 分布在不同网络`);
else {
lines.push(`🔴 发现 ${shortCount} 处信号短路！MCU ${mcuRef} 的多个 GPIO 被连到同一网络：`);
for (const [netName, pins] of gpioNetMap) {
lines.push(`   🔴 网络【${netName}】同时连了 ${pins.length} 个 GPIO: ${pins.map(p => `${p.pinNumber}(${p.pinName})`).join(', ')}`);
}
}
}
for (const netName of Object.keys(netToPins)) {
const pinsInNet = netToPins[netName];
if (pinsInNet.some(p => /^(VDD|VCC|3V3|5V|VBUS|VIN)/i.test((p.pinName || '').trim())) && pinsInNet.some(p => /^(GND|VSS|VSSA|AGND|DGND|PGND)$/i.test((p.pinName || '').trim()))) {
lines.push(`🔴 电源短路：网络【${netName}】同时含 VDD/VCC 和 GND`);
}
}
for (const netName of Object.keys(netToPins)) {
if (/^(GND|5V|3V3|VBUS|VIN)$/i.test(netName)) {
lines.push(`ℹ️ 电源网络【${netName}】共 ${netToPins[netName].length} 个引脚（${netToPins[netName].length > 5 ? '菊花链/主干' : '独立标签'}）`);
}
}
return lines;
}

async function checkOverlapsInternal(silent: boolean): Promise<string> {
const lines: string[] = [];
try {
const fetched = await fetchAllWiresWithRetry(5, 600);
if (!fetched) {
lines.push('❌ 检测失败：无法从 EDA 获取走线数据');
if (!silent) eda.sys_Dialog.showInformationMessage(lines.join('\n'), '线路重叠检测');
return lines.join('\n');
}
const { wires } = fetched;
const segments: LineSegment[] = [];
for (let i = 0; i < wires.length; i++) {
segments.push(...extractWireSegments(wires[i], i));
}
const overlaps: OverlapInfo[] = [];
for (let i = 0; i < segments.length; i++) {
for (let j = i + 1; j < segments.length; j++) {
if (segments[i].wireIdx === segments[j].wireIdx) continue;
const ov = segmentsOverlap(segments[i], segments[j]);
if (ov) overlaps.push({ net1: segments[i].net, net2: segments[j].net, sameNet: segments[i].net === segments[j].net, x1: ov.x1, y1: ov.y1, x2: ov.x2, y2: ov.y2, length: ov.length });
}
}
const badOverlaps = overlaps.filter(o => !o.sameNet);
lines.push('=== 线路重叠检测 ===');
if (badOverlaps.length === 0) lines.push(`✅ 无危险重叠（${segments.length} 段线段）`);
else {
lines.push(`🔴 危险重叠: ${badOverlaps.length} 处`);
badOverlaps.slice(0, 10).forEach((o, i) => lines.push(`${i + 1}. 【${o.net1}】 × 【${o.net2}】  (${o.x1},${o.y1})→(${o.x2},${o.y2})`));
}
if (!silent) eda.sys_Dialog.showInformationMessage(lines.join('\n'), '线路重叠检测');
} catch (e) { lines.push(`❌ 检测出错: ${String(e)}`); }
return lines.join('\n');
}

export async function checkWireOverlaps(): Promise<void> { await checkOverlapsInternal(false); }

interface ExecutionOutcome { ok: boolean; error?: string; report?: string; }

async function executeCircuitJson(jsonStr: string): Promise<ExecutionOutcome> {
const outcome: ExecutionOutcome = { ok: false, error: '未知错误' };
if (isGenerating) {
eda.sys_Dialog.showInformationMessage('⚠️ 正在生成中，请稍候…', '提示');
outcome.error = '已有电路生成任务正在执行';
return outcome;
}

// 🌟 检查画布是否为空
try {
const existingComps = await eda.sch_PrimitiveComponent.getAll();
// FORCE_CONFIRM_CHECK
const realComps = existingComps ? existingComps.filter((comp: any) => {
const designator = comp.getState_Designator?.() || '';
// 过滤掉明显的图纸、标题栏等非元件
if (!designator) return false;
if (designator.includes('Drawing') || designator === 'A4') return false;
return /^[A-Z]+\d+$/i.test(designator);
}) : [];

if (realComps.length > 0) {
// 发现有元件，弹窗询问用户是否强制继续
const shouldContinue = confirm('⚠️ 检测到画布上似乎已有元件（或图框）。\n如果确认画布是空的，请点击“确定”继续生成；\n如果画布真的有元件，请点击“取消”并手动新建工程。');
if (!shouldContinue) {
outcome.error = '用户取消生成';
return outcome;
}
}
} catch (e) {}

isGenerating = true;
const startTime = Date.now();
const log: string[] = [];
const errLog: string[] = [];

// 🌟 显示 Loading 遮罩
try {
if ((eda.sys_Message as any)?.showLoading) {
(eda.sys_Message as any).showLoading('AI 正在生成电路，请勿操作画布，预计需要 30~60 秒...');
}
} catch (e) {}

try {
let config: any;
try { config = JSON.parse(jsonStr); }
catch (e) {
outcome.error = `JSON 解析失败: ${String(e)}`;
log.push(`❌ ${outcome.error}`);
return outcome;
}

const { components } = config;
if (!Array.isArray(components)) {
outcome.error = 'JSON 格式错误';
log.push(`❌ ${outcome.error}`);
return outcome;
}

// 供“全坐标报告”使用，必须在解析成功后立即保存。
lastCircuitConfig = config;

if (Array.isArray(config.warnings) && config.warnings.length > 0) {
log.push('=== 生成警告 ===');
for (const warning of config.warnings) log.push(`⚠️ ${String(warning)}`);
}

const pinsByRef: Record<string, any[]> = {};
const usedDesignators = new Set<string>();
const failedComponents: string[] = [];

log.push(`=== 放置元件 (${components.length} 个) ===`);

for (const comp of components) {
let target: any = null;
if (comp.lcsc) {
target = await findComponentByLcsc(comp.lcsc, log);
if (!target && comp.name) {
try { const r = await eda.lib_Device.search(comp.name, undefined, undefined, undefined, 3, 1); if (r && r.length > 0) target = r[0]; } catch(e) {}
}
}
if (!target && comp.search) {
try { const r = await eda.lib_Device.search(comp.search, undefined, undefined, undefined, 5, 1); if (r && r.length > 0) target = r[0]; } catch (e) {}
}
if (!target && comp.name) {
try {
const r = await eda.lib_Device.search(comp.name, undefined, undefined, undefined, 5, 1);
if (r && r.length > 0) { target = r[0]; log.push(`🔧 兜底搜索: ${comp.ref} 找到 ${r[0].name || r[0].description}`); }
} catch (e) {}
}
if (!target || !target.uuid) { log.push(`❌ 未找到: ${comp.ref} (lcsc=${comp.lcsc})`); failedComponents.push(comp.ref); continue; }

const rotation = comp.rotation ?? 0;
const x = Math.round(comp.x || 500);
const y = Math.round(comp.y || 500);

let created: any = null;
try {
created = await eda.sch_PrimitiveComponent.create(
{ libraryUuid: '0819f05c4eef4c71ace90d822a990e87', uuid: target.uuid },
x, y, '', rotation, false, true, true
);
} catch (e) { log.push(`❌ ${comp.ref} create 异常: ${String(e).substring(0, 100)}`); failedComponents.push(comp.ref); continue; }
if (!created) { log.push(`❌ ${comp.ref} create 返回空`); failedComponents.push(comp.ref); continue; }

let fd = comp.ref;
if (usedDesignators.has(fd)) fd = `${fd}_${usedDesignators.size + 1}`;
usedDesignators.add(fd);

try { await eda.sch_PrimitiveComponent.modify(created.getState_PrimitiveId(), { designator: fd, name: comp.name || target.name || fd }); } catch (e) {}

const pins = await eda.sch_PrimitiveComponent.getAllPinsByPrimitiveId(created.getState_PrimitiveId());
const refPinsRaw: any[] = [];
if (pins) for (const pin of pins) refPinsRaw.push({ x: getPinX(pin), y: getPinY(pin), pinName: getPinName(pin), pinNumber: getPinNumber(pin), ref: fd, primitive: pin });

let cx = x, cy = y;
if (refPinsRaw.length > 0) {
cx = Math.round(refPinsRaw.reduce((s, p) => s + p.x, 0) / refPinsRaw.length);
cy = Math.round(refPinsRaw.reduce((s, p) => s + p.y, 0) / refPinsRaw.length);
}
pinsByRef[fd] = refPinsRaw.map(p => ({ ...p, cx, cy }));
log.push(`✅ ${fd} (${pinsByRef[fd].length} 引脚)`);
}

const nets = config.nets;
const unusedRefs: string[] = [...(config.unused || [])];
const netToPins: Record<string, any[]> = {};
const refToNets: Record<string, string[]> = {};

function addPinToNet(pin: any, netName: string): void {
if (!netToPins[netName]) netToPins[netName] = [];
if (!netToPins[netName].find(p => p.ref === pin.ref && p.pinNumber === pin.pinNumber)) netToPins[netName].push(pin);
}

if (nets && typeof nets === 'object') {
for (const netName of Object.keys(nets)) {
const items: string[] = nets[netName];
if (!Array.isArray(items)) continue;
for (const item of items) {
if (typeof item !== 'string' || !item.includes('.')) continue;
const dotIdx = item.indexOf('.');
const compRef = item.substring(0, dotIdx);
const pinId = item.substring(dotIdx + 1);
const refPins = pinsByRef[compRef];
if (!refPins) continue;

let pin = refPins.find(p => p.pinNumber === pinId);
if (!pin) pin = refPins.find(p => (p.pinName || '').toUpperCase() === pinId.toUpperCase());
if (!pin) pin = refPins.find(p => normalizePinName(p.pinName || '') === normalizePinName(pinId));
if (!pin) { log.push(`⚠️ ${netName}: 找不到引脚 ${item}`); continue; }
addPinToNet(pin, netName);
}
}
for (const netName of Object.keys(nets)) {
const items: string[] = nets[netName];
if (!Array.isArray(items)) continue;
for (const item of items) {
if (typeof item !== 'string' || item.includes('.')) continue;
if (!refToNets[item]) refToNets[item] = [];
if (!refToNets[item].includes(netName)) refToNets[item].push(netName);
}
}
for (const ref of Object.keys(refToNets)) {
const refPins = pinsByRef[ref];
if (!refPins || isPassiveComponent(refPins)) continue;
for (const netName of refToNets[ref]) {
const u = netName.toUpperCase();
for (const pin of refPins) { if (pinMatchesNet(pin.pinName, u)) addPinToNet(pin, netName); }
}
}
for (const ref of Object.keys(refToNets)) {
const refPins = pinsByRef[ref];
if (!refPins || !isPassiveComponent(refPins)) continue;
let hasPin = false;
for (const n of Object.keys(netToPins)) if (netToPins[n].some(p => p.ref === ref)) hasPin = true;
if (hasPin) continue;

const sorted = [...refPins].sort((a, b) => (parseInt(a.pinNumber) || 0) - (parseInt(b.pinNumber) || 0));
const netsOfComp = refToNets[ref];
if (netsOfComp.length >= 2) {
const ordered = [...netsOfComp.filter(n => !isGndNet(n)), ...netsOfComp.filter(n => isGndNet(n))];
addPinToNet(sorted[0], ordered[0]);
addPinToNet(sorted[1], ordered[1]);
log.push(`🔧 ${ref}: ${sorted[0].pinNumber}→${ordered[0]}, ${sorted[1].pinNumber}→${ordered[1]}`);
} else if (netsOfComp.length === 1) {
addPinToNet(sorted[0], netsOfComp[0]);
addPinToNet(sorted[1], 'GND');
log.push(`🔧 ${ref}: ${sorted[0].pinNumber}→${netsOfComp[0]}, ${sorted[1].pinNumber}→GND`);
}
}
}

for (const ref of Object.keys(pinsByRef)) {
for (const pin of pinsByRef[ref]) {
if (isShellPin(pin.pinName)) {
let inNet = false;
for (const netName of Object.keys(netToPins)) if (netToPins[netName].find(p => p.ref === pin.ref && p.pinNumber === pin.pinNumber)) { inNet = true; break; }
if (!inNet) addPinToNet(pin, 'GND');
}
}
}
for (const ref of Object.keys(pinsByRef)) {
for (const pin of pinsByRef[ref]) {
if (isBootPin(pin.pinName)) {
let inNet = false;
for (const netName of Object.keys(netToPins)) if (netToPins[netName].find(p => p.ref === pin.ref && p.pinNumber === pin.pinNumber)) { inNet = true; break; }
if (!inNet) { addPinToNet(pin, 'GND'); log.push(`🔧 ${pin.ref}.${pin.pinNumber} (${pin.pinName}) 自动接 GND`); }
}
}
}

const EXIT_DIST = 80;
function getExitPoint(pin: any): { x: number; y: number } {
const px = Math.round(pin.x);
const py = Math.round(pin.y);
const dx = px - pin.cx;
const dy = py - pin.cy;
if (Math.abs(dx) > Math.abs(dy)) return { x: dx > 0 ? px + EXIT_DIST : px - EXIT_DIST, y: py };
return { x: px, y: dy > 0 ? py + EXIT_DIST : py - EXIT_DIST };
}

log.push('');
log.push(`=== 布线 ===`);

const allPins: any[] = [];
for (const ref of Object.keys(pinsByRef)) for (const pin of pinsByRef[ref]) allPins.push(pin);
if (allPins.length === 0) {
outcome.error = '没有可用的元件引脚，无法布线';
log.push(`❌ ${outcome.error}`);
return outcome;
}

const allY = allPins.map(p => p.y);
const maxYGlobal = Math.max(...allY);
const minYGlobal = Math.min(...allY);

const orderedNets: { name: string; pins: any[]; type: string }[] = [];
for (const n of Object.keys(netToPins)) if (isGndNet(n)) orderedNets.push({ name: n, pins: netToPins[n], type: 'gnd' });
for (const n of Object.keys(netToPins)) if (isPowerNet(n)) orderedNets.push({ name: n, pins: netToPins[n], type: 'pwr' });
for (const n of Object.keys(netToPins)) if (is3V3Net(n)) orderedNets.push({ name: n, pins: netToPins[n], type: '3v3' });
for (const n of Object.keys(netToPins)) if (!isGndNet(n) && !isPowerNet(n) && !is3V3Net(n)) orderedNets.push({ name: n, pins: netToPins[n], type: 'sig' });

let upperIdx = 0, lowerIdx = 0;

for (const netInfo of orderedNets) {
const { name, pins, type } = netInfo;
if (pins.length === 0) continue;

if (type === 'gnd' || type === 'pwr' || type === '3v3') {
let flagType: 'Power' | 'Ground' = 'Power';
let flagNetName = name;
if (type === 'gnd') { flagType = 'Ground'; flagNetName = 'GND'; }
else if (type === 'pwr') flagNetName = '5V';
else if (type === '3v3') flagNetName = '3V3';

let okCount = 0;
for (const pin of pins) {
const px = Math.round(pin.x), py = Math.round(pin.y);
let ex = px, ey = py, rotation = 0;
if (type === 'gnd') { ey += 120; rotation = 0; } else { ey -= 120; rotation = 0; }
await safeAwait(() => eda.sch_PrimitiveWire.create([[px, py, ex, ey]], 'NET_' + name), errLog);
if (await safeAwait(() => eda.sch_PrimitiveComponent.createNetFlag(flagType, flagNetName, ex, ey, rotation, false), errLog)) okCount++;
}
log.push(`  → ${name} (${type}): 独立打标签 ${okCount}/${pins.length}`);
} else {
const upperPins = pins.filter(p => p.y > p.cy);
const lowerPins = pins.filter(p => p.y <= p.cy);
const upperTrunkY = upperPins.length > 0 ? Math.round(Math.max(...upperPins.map(p => p.y)) + 60 + upperIdx * 20) : 0;
const lowerTrunkY = lowerPins.length > 0 ? Math.round(Math.min(...lowerPins.map(p => p.y)) - 60 - lowerIdx * 20) : 0;

let upperOk = 0, lowerOk = 0;

if (upperPins.length > 0) {
const xs = upperPins.map(p => getExitPoint(p).x);
const uMinX = Math.min(...xs), uMaxX = Math.max(...xs);
if (uMinX !== uMaxX) await safeAwait(() => eda.sch_PrimitiveWire.create([[uMinX, upperTrunkY, uMaxX, upperTrunkY]], 'NET_' + name), errLog);
for (const pin of upperPins) {
const exit = getExitPoint(pin);
const px = Math.round(pin.x), py = Math.round(pin.y);
const ex = Math.round(exit.x), ey = Math.round(exit.y);
const path: number[][] = [];
if (ex !== px || ey !== py) path.push([px, py, ex, ey]);
if (ey !== upperTrunkY) path.push([ex, ey, ex, upperTrunkY]);
if (path.length > 0 && await safeAwait(() => eda.sch_PrimitiveWire.create(path, 'NET_' + name), errLog)) upperOk++;
}
}

if (lowerPins.length > 0) {
const xs = lowerPins.map(p => getExitPoint(p).x);
const lMinX = Math.min(...xs), lMaxX = Math.max(...xs);
if (lMinX !== lMaxX) await safeAwait(() => eda.sch_PrimitiveWire.create([[lMinX, lowerTrunkY, lMaxX, lowerTrunkY]], 'NET_' + name), errLog);
for (const pin of lowerPins) {
const exit = getExitPoint(pin);
const px = Math.round(pin.x), py = Math.round(pin.y);
const ex = Math.round(exit.x), ey = Math.round(exit.y);
const path: number[][] = [];
if (ex !== px || ey !== py) path.push([px, py, ex, ey]);
if (ey !== lowerTrunkY) path.push([ex, ey, ex, lowerTrunkY]);
if (path.length > 0 && await safeAwait(() => eda.sch_PrimitiveWire.create(path, 'NET_' + name), errLog)) lowerOk++;
}
}

if (upperPins.length > 0 && lowerPins.length > 0) {
const connectX = Math.round(Math.min(...pins.map(p => p.cx)) - 60);
await safeAwait(() => eda.sch_PrimitiveWire.create([[connectX, lowerTrunkY, connectX, upperTrunkY]], 'NET_' + name), errLog);
await safeAwait(() => eda.sch_PrimitiveWire.create([[connectX, upperTrunkY, Math.min(...upperPins.map(p => getExitPoint(p).x)), upperTrunkY]], 'NET_' + name), errLog);
await safeAwait(() => eda.sch_PrimitiveWire.create([[connectX, lowerTrunkY, Math.min(...lowerPins.map(p => getExitPoint(p).x)), lowerTrunkY]], 'NET_' + name), errLog);
}

log.push(`  → ${name} (sig): 上${upperOk}/${upperPins.length}, 下${lowerOk}/${lowerPins.length}`);
if (upperPins.length > 0) upperIdx++;
if (lowerPins.length > 0) lowerIdx++;
}
}

const inNetKeysNow = new Set<string>();
for (const n of Object.keys(netToPins)) for (const p of netToPins[n]) inNetKeysNow.add(`${p.ref}.${p.pinNumber}`);
for (const ref of Object.keys(pinsByRef)) {
for (const pin of pinsByRef[ref]) {
const key = `${pin.ref}.${pin.pinNumber}`;
if (!inNetKeysNow.has(key) && !unusedRefs.includes(key) && (isNoConnectPin(pin.pinName) || isGpioPin(pin.pinName))) unusedRefs.push(key);
}
}

const unusedSetNow = new Set(unusedRefs);
const autoAddedUnused: string[] = [];
for (const ref of Object.keys(pinsByRef)) {
for (const pin of pinsByRef[ref]) {
const key = `${pin.ref}.${pin.pinNumber}`;
if (!inNetKeysNow.has(key) && !unusedSetNow.has(key)) { unusedSetNow.add(key); autoAddedUnused.push(`${key}(${pin.pinName})`); }
}
}
if (autoAddedUnused.length > 0) {
log.push('');
log.push(`🔧 自动兜底标记悬空: ${autoAddedUnused.join(', ')}`);
unusedRefs.length = 0;
for (const u of unusedSetNow) unusedRefs.push(u);
}

// 把 unused 引脚真正在 EDA 里打上不连接（NC）标记。
let ncMarked = 0, ncFailed = 0;
for (const ref of Object.keys(pinsByRef)) {
for (const pin of pinsByRef[ref]) {
const key = `${pin.ref}.${pin.pinNumber}`;
if (inNetKeysNow.has(key) || !unusedSetNow.has(key)) continue;
try {
if (pin.primitive && typeof pin.primitive.setState_NoConnected === 'function') {
const editablePin = typeof pin.primitive.toAsync === 'function' ? pin.primitive.toAsync() : pin.primitive;
editablePin.setState_NoConnected(true);
if (typeof editablePin.done === 'function') await editablePin.done();
ncMarked++;
} else {
ncFailed++;
}
} catch (e) { ncFailed++; }
}
}
if (ncMarked > 0 || ncFailed > 0) {
log.push(`🔧 不连接(NC)标记: ${ncMarked} 成功 / ${ncFailed} 失败`);
}

const allPinKeys = new Set<string>();
for (const ref of Object.keys(pinsByRef)) for (const pin of pinsByRef[ref]) allPinKeys.add(`${pin.ref}.${pin.pinNumber}`);
const inNetKeys = new Set<string>();
for (const n of Object.keys(netToPins)) for (const p of netToPins[n]) inNetKeys.add(`${p.ref}.${p.pinNumber}`);
const unconnected: string[] = [];
for (const key of allPinKeys) if (!inNetKeys.has(key) && !unusedSetNow.has(key)) unconnected.push(key);

log.push('');
log.push(`=== 完整性检查 ===`);
log.push(`总引脚数: ${allPinKeys.size} / 已连接: ${inNetKeys.size} / 悬空(unused): ${unusedSetNow.size}`);
if (unconnected.length > 0) log.push(`⚠️ 未连接也未标记悬空: ${unconnected.join(', ')}`);
else log.push('✅ 所有引脚都有归宿');

if (errLog.length > 0) {
log.push('');
log.push(`=== 异常 (前8条) ===`);
log.push([...new Set(errLog)].slice(0, 8).join('\n'));
}

log.push('');
log.push('');
log.push('=== 信号/电源短路检测 ===');
const shortReports = detectSignalShorts(netToPins, pinsByRef);
for (const line of shortReports) log.push(line);

const overlapReport = await checkOverlapsInternal(true);
log.push(overlapReport);

if (failedComponents.length > 0) {
outcome.ok = false;
outcome.error = `部分元件未能放置: ${failedComponents.join(', ')}`;
} else {
outcome.ok = true;
outcome.error = undefined;
}
}
catch (e) {
outcome.ok = false;
outcome.error = `严重错误: ${String(e)}`;
log.push('');
log.push(`❌ ${outcome.error}`);
}
finally {
isGenerating = false;
// 🌟 关闭 Loading 遮罩
try { if ((eda.sys_Message as any)?.hideLoading) (eda.sys_Message as any).hideLoading(); } catch (e) {}

const elapsed = Math.round((Date.now() - startTime) / 1000);
log.push('');
log.push('⏱️ 本次生成总耗时: ' + elapsed + ' 秒');
const report = log.join('\n');
outcome.report = report;
const title = outcome.ok ? '✅ 执行报告 · 生成完成' : '❌ 执行报告 · 生成失败';
eda.sys_Dialog.showInformationMessage(report, title);
}
return outcome;
}

export async function generateFromQuery(): Promise<void> {
// 这里不是“读取查询文件”，而是高级用户手动粘贴 JSON 的入口。
// 示例改为引脚级网络，避免旧示例中 U1 这种元件级网络对非无源器件无法匹配的问题。
const CIRCUIT_JSON = JSON.stringify({
components: [{ ref: 'U1', lcsc: 'C84681', x: 450, y: 450, rotation: 0, name: 'CH340C' }],
nets: { '5V': ['U1.16'], 'GND': ['U1.1'], '3V3': ['U1.4'] },
unused: [],
}, null, 2);
eda.sys_Dialog.showInputDialog('粘贴电路 JSON：', '确认后放置元件并连线', '生成电路', 'text', CIRCUIT_JSON, {},
async (input: string) => { if (input) await executeCircuitJson(input); });
}

const WS_ID = 'ai-bridge';
const WS_URI = 'ws://127.0.0.1:49620';

export function connectToBridge(): void {
try {
eda.sys_WebSocket.register(
WS_ID, WS_URI,
async (event) => {
try {
const msg = JSON.parse(event.data as string);
if (msg.type === 'search-component-request') {
const results = await handleSearchComponent(msg.keyword);
eda.sys_WebSocket.send(WS_ID, JSON.stringify({ type: 'search-component-result', requestId: msg.requestId, results }));
return;
}
if (msg.type === 'get-pins-request') {
const pins = await handleGetPins(msg.uuid, msg.libraryUuid);
eda.sys_WebSocket.send(WS_ID, JSON.stringify({ type: 'get-pins-result', requestId: msg.requestId, pins }));
return;
}
if (msg.type === 'generate-circuit') {
let result: ExecutionOutcome;
try {
result = await executeCircuitJson(msg.data);
} catch (e) {
result = { ok: false, error: String(e) };
}
try {
eda.sys_WebSocket.send(WS_ID, JSON.stringify({
type: 'generate-circuit-result',
requestId: msg.requestId,
ok: result.ok,
error: result.error || '',
}));
} catch (e) {
console.error('发送生成结果失败:', e);
}
}
} catch (e) { console.error('处理消息失败:', e); }
},
() => {
try { eda.sys_WebSocket.send(WS_ID, JSON.stringify({ type: 'register-eda' })); } catch (e) {}
}
);
} catch (e) { eda.sys_Dialog.showInformationMessage(`连接失败: ${String(e)}`, '错误'); }
}

export function disconnectBridge(): void { try { eda.sys_WebSocket.close(WS_ID, 1000, '用户主动断开'); } catch (e) {} }

export async function reportAllCoordinates(): Promise<void> {
try {
const reportLines: string[] = [];
const allComponents = await eda.sch_PrimitiveComponent.getAll();
const wires = await eda.sch_PrimitiveWire.getAll();
const segments: LineSegment[] = [];
let wireIdx = 0;
for (const wire of wires || []) segments.push(...extractWireSegments(wire, wireIdx++));

const cfg = lastCircuitConfig || {};
const allNets = (cfg.nets && typeof cfg.nets === 'object') ? cfg.nets : {};
const normNet = (name: string): string => String(name || '').toUpperCase().replace(/^NET_/, '');
const pinNetMap = new Map<string, Set<string>>();
for (const n of Object.keys(allNets)) {
const items = allNets[n];
if (!Array.isArray(items)) continue;
for (const item of items) {
if (typeof item !== 'string' || !item.includes('.')) continue;
if (!pinNetMap.has(item)) pinNetMap.set(item, new Set<string>());
pinNetMap.get(item)!.add(normNet(n));
}
}
const hasConfig = Object.keys(allNets).length > 0;
const unusedSet = new Set<string>(Array.isArray(cfg.unused) ? cfg.unused : []);

function nearestDist(px: number, py: number, nets?: Set<string>): number {
let minD = Infinity;
for (const seg of segments) {
if (nets && nets.size > 0 && !nets.has(normNet(seg.net))) continue;
const dx = seg.x2 - seg.x1, dy = seg.y2 - seg.y1;
const l2 = dx * dx + dy * dy;
if (l2 === 0) {
const d = Math.sqrt((px - seg.x1) ** 2 + (py - seg.y1) ** 2);
if (d < minD) minD = d;
continue;
}
let t = ((px - seg.x1) * dx + (py - seg.y1) * dy) / l2;
t = Math.max(0, Math.min(1, t));
const d = Math.sqrt((px - (seg.x1 + t * dx)) ** 2 + (py - (seg.y1 + t * dy)) ** 2);
if (d < minD) minD = d;
}
return minD;
}

reportLines.push(`=== 器件 (共 ${allComponents?.length ?? 0} 个) ===`);
if (!hasConfig) reportLines.push('（未加载本次生成网表：只按任意走线的几何距离检查，不能证明网络名正确）');
for (const comp of allComponents || []) {
const designator = comp.getState_Designator?.() || '';
if (!designator) {
const ci = comp.getState_Component?.();
reportLines.push(`【网络标识】类型: ${ci?.name ?? '?'} 网络: ${comp.getState_Net?.() ?? '?'}`);
continue;
}
reportLines.push(`【${designator}】`);
const pins = await eda.sch_PrimitiveComponent.getAllPinsByPrimitiveId(comp.getState_PrimitiveId());
if (pins) for (const pin of pins) {
const pinNumber = getPinNumber(pin);
const pinName = getPinName(pin);
const px = getPinX(pin);
const py = getPinY(pin);
const pinKey = `${designator}.${pinNumber}`;
const netsOfPin = pinNetMap.get(pinKey);

if (!hasConfig) {
const d = nearestDist(px, py);
reportLines.push(`  ${d < 1 ? '✅' : '❌'} ${pinNumber} (${pinName}): (${px}, ${py}) 距离=${Number.isFinite(d) ? d.toFixed(2) : '无走线'}（无网表配置，仅几何）`);
continue;
}
if (!netsOfPin || netsOfPin.size === 0) {
if (unusedSet.has(pinKey)) reportLines.push(`  ⚪ ${pinNumber} (${pinName}): (${px}, ${py}) 未使用（unused/NC）`);
else reportLines.push(`  ❌ ${pinNumber} (${pinName}): (${px}, ${py}) 未分配网络`);
continue;
}
const netLabel = [...netsOfPin].join('/');
const d = nearestDist(px, py, netsOfPin);
if (!Number.isFinite(d)) {
reportLines.push(`  ❌ ${pinNumber} (${pinName}): (${px}, ${py}) 未找到网络 [${netLabel}] 的走线`);
} else {
reportLines.push(`  ${d < 1 ? '✅' : '❌'} ${pinNumber} (${pinName}): (${px}, ${py}) [${netLabel}] 距离=${d.toFixed(2)}`);
}
}
}

eda.sys_Dialog.showInformationMessage(reportLines.join('\n'), '全坐标报告');
} catch (e) { eda.sys_Dialog.showInformationMessage(`报告出错: ${String(e)}`, '错误'); }
}
