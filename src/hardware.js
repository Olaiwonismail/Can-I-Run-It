import os from 'node:os';
import fs from 'node:fs';
import { execFile } from 'node:child_process';
import { lookupGpu, lookupApple, isIntegrated, guessBandwidth } from './gpus.js';
import { approximateRam, modulesFromUdev } from './ram.js';

const GB = 1e9;
/** RAM and VRAM are sold in binary GB; file sizes are decimal. All maths here is decimal. */
export const GIB = 1.073741824;
const run = (cmd, args, timeout = 15000) => new Promise(resolve => {
  execFile(cmd, args, { timeout, windowsHide: true, maxBuffer: 8e6 }, (err, out) => resolve(err ? '' : String(out)));
});
const arr = x => (x == null ? [] : Array.isArray(x) ? x : [x]);
const cleanName = s => String(s || '').replace(/\((R|TM)\)/gi, '').replace(/\s+/g, ' ').trim();

export async function detect({ refresh } = {}) {
  const hw = {
    os: osName(),
    platform: process.platform,
    cpu: { name: cleanName(os.cpus()[0]?.model) || 'Unknown CPU', threads: os.cpus().length, cores: null },
    ram: { total: os.totalmem() / GB, free: os.freemem() / GB, bandwidth: null, type: null, assumed: false },
    gpus: [], integrated: [], unified: false, diskFree: null,
  };
  try { const s = fs.statfsSync(os.homedir()); hw.diskFree = (s.bavail * s.bsize) / GB; } catch { /* optional */ }

  const nvidia = nvidiaGpus();
  if (process.platform === 'win32') await windows(hw);
  else if (process.platform === 'darwin') await mac(hw);
  else await linux(hw);

  // nvidia-smi is authoritative for NVIDIA cards, so it replaces the OS listing.
  const nv = await nvidia;
  if (nv.length) hw.gpus = [...nv, ...hw.gpus.filter(g => !/nvidia|geforce|quadro|tesla/i.test(g.name))];
  if (!hw.ram.bandwidth) {
    hw.ram.bandwidth = await approximateRam(hw, { refresh });
    if (hw.ram.bandwidth) hw.ram.timed = true;
    else { hw.ram.bandwidth = 45; hw.ram.assumed = true; }
  }
  return hw;
}

export function makeGpu(name, vram) {
  const known = lookupGpu(name);
  const size = vram || (known?.vram || 0) * GIB;
  return { name: cleanName(name), vram: size, bandwidth: known?.bandwidth ?? guessBandwidth(size), guessed: !known, bench: known?.bench ?? null };
}

async function nvidiaGpus() {
  const out = await run('nvidia-smi', ['--query-gpu=name,memory.total', '--format=csv,noheader,nounits']);
  return out.trim().split('\n').filter(Boolean).map(l => {
    const i = l.lastIndexOf(',');
    const mib = parseFloat(l.slice(i + 1));
    return makeGpu(l.slice(0, i), mib ? (mib * 1048576) / GB : 0);
  }).filter(g => g.vram > 0);
}

/** RAM bandwidth in GB/s from transfer rate and module count. */
export function ramBandwidth(mts, modules, cpuName) {
  if (!mts) return null;
  let bits = modules >= 2 ? 128 : 64;                                   // dual / single channel
  if (/epyc|xeon|threadripper/i.test(cpuName)) bits = Math.min(modules, 8) * 64;
  if (/ryzen ai max/i.test(cpuName)) bits = 256;                        // Strix Halo
  return (mts * bits) / 8 / 1000;
}

const SMBIOS = { 20: 'DDR', 21: 'DDR2', 24: 'DDR3', 26: 'DDR4', 27: 'LPDDR', 28: 'LPDDR2', 29: 'LPDDR3', 30: 'LPDDR4', 34: 'DDR5', 35: 'LPDDR5' };

async function windows(hw) {
  const script = `
$ErrorActionPreference='SilentlyContinue'; $ProgressPreference='SilentlyContinue'
[Console]::OutputEncoding=[Text.Encoding]::UTF8
$reg=Get-ItemProperty 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}\\0*' | ForEach-Object {
  $q=$_.'HardwareInformation.qwMemorySize'; if($q -is [byte[]]){$q=[BitConverter]::ToUInt64($q,0)}
  [pscustomobject]@{n=$_.DriverDesc;m=[double]$q} }
[pscustomobject]@{
  cpu=@(Get-CimInstance Win32_Processor | Select-Object Name,NumberOfCores)
  mem=@(Get-CimInstance Win32_PhysicalMemory | Select-Object Capacity,Speed,ConfiguredClockSpeed,SMBIOSMemoryType)
  gpu=@(Get-CimInstance Win32_VideoController | Select-Object Name,AdapterRAM)
  reg=@($reg)
} | ConvertTo-Json -Depth 4 -Compress`;
  let d;
  try { d = JSON.parse(await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], 25000)); } catch { return; }
  const cpu = arr(d.cpu);
  if (cpu.length) { hw.cpu.name = cleanName(cpu[0].Name); hw.cpu.cores = cpu.reduce((a, c) => a + (c.NumberOfCores || 0), 0) || null; }
  const mem = arr(d.mem);
  if (mem.length) {
    const mts = mem[0].ConfiguredClockSpeed || mem[0].Speed;
    hw.ram.bandwidth = ramBandwidth(mts, mem.length, hw.cpu.name);
    hw.ram.type = [SMBIOS[mem[0].SMBIOSMemoryType], mts].filter(Boolean).join('-') || null;
  }
  for (const g of arr(d.gpu)) {
    if (!g.Name || /basic (display|render)|virtual|remote|parsec|meta |citrix|vmware|hyper-v/i.test(g.Name)) continue;
    if (isIntegrated(g.Name)) { hw.integrated.push(cleanName(g.Name)); continue; }
    // AdapterRAM is a 32-bit field that tops out at 4 GB; the registry has the real size.
    const real = Math.max(0, ...arr(d.reg).filter(r => r.n === g.Name).map(r => r.m || 0));
    hw.gpus.push(makeGpu(g.Name, (real || 0) / GB || (lookupGpu(g.Name)?.vram || 0) * GIB || (g.AdapterRAM || 0) / GB));
  }
}

export async function mac(hw, sh = run, arch = os.arch()) {
  const report = async type => { try { return JSON.parse(await sh('/usr/sbin/system_profiler', [type, '-json']))[type] || []; } catch { return []; } };
  const [brand, cores] = await Promise.all([sh('/usr/sbin/sysctl', ['-n', 'machdep.cpu.brand_string']), sh('/usr/sbin/sysctl', ['-n', 'hw.physicalcpu'])]);
  if (brand.trim()) hw.cpu.name = cleanName(brand);
  hw.cpu.cores = parseInt(cores, 10) || null;
  if (arch === 'arm64' || /apple/i.test(hw.cpu.name)) {
    let chip = lookupApple(hw.cpu.name);
    if (!chip) {                                                        // an Intel build of Node sees "VirtualApple"
      const real = (await report('SPHardwareDataType'))[0]?.chip_type;
      if (real) { hw.cpu.name = cleanName(real); chip = lookupApple(real); }
    }
    hw.unified = true;
    hw.ram.type = 'unified';
    hw.ram.bandwidth = chip?.bandwidth ?? 100;
    hw.ram.bench = chip?.bench ?? null;
    hw.ram.assumed = !chip || chip.guessed;
    return;
  }
  // Intel Macs: Ollama and friends only use the processor, so the graphics are named but not counted.
  const [memory, screens] = await Promise.all([report('SPMemoryDataType'), report('SPDisplaysDataType')]);
  const sticks = memory.flatMap(m => m._items || []).filter(d => parseInt(d.dimm_speed, 10) > 0);
  if (sticks.length) {
    const mts = parseInt(sticks[0].dimm_speed, 10);
    hw.ram.bandwidth = ramBandwidth(mts, sticks.length, hw.cpu.name);
    hw.ram.type = `${/DDR\d/.test(sticks[0].dimm_type) ? sticks[0].dimm_type : 'RAM'}-${mts}`;
  }
  hw.integrated = screens.map(g => cleanName(g.sppci_model || g._name)).filter(Boolean);
}

async function linux(hw) {
  const [lspci, dmi, lscpu, udev] = await Promise.all([run('lspci', []), run('dmidecode', ['-t', 'memory']), run('lscpu', []), run('udevadm', ['info', '-q', 'property', '-p', '/devices/virtual/dmi/id'])]);
  const per = +(lscpu.match(/Core\(s\) per socket:\s*(\d+)/)?.[1] || 0), sock = +(lscpu.match(/Socket\(s\):\s*(\d+)/)?.[1] || 1);
  hw.cpu.cores = per * sock || null;
  const speeds = [...dmi.matchAll(/Configured (?:Memory|Clock) Speed:\s*(\d+)/g)].map(m => +m[1]); // needs root; empty otherwise
  if (speeds.length) {
    hw.ram.bandwidth = ramBandwidth(speeds[0], speeds.length, hw.cpu.name);
    hw.ram.type = `${dmi.match(/Type:\s*((?:LP)?DDR\d)/)?.[1] || 'RAM'}-${speeds[0]}`;
  } else {
    const m = modulesFromUdev(udev);
    if (m) { hw.ram.bandwidth = ramBandwidth(m.mts, m.count, hw.cpu.name); hw.ram.type = `${m.type || 'RAM'}-${m.mts}`; }
  }
  const amdVram = [];
  try {
    for (const c of fs.readdirSync('/sys/class/drm').filter(n => /^card\d+$/.test(n))) {
      try { amdVram.push(+fs.readFileSync(`/sys/class/drm/${c}/device/mem_info_vram_total`, 'utf8') / GB); } catch { /* not amdgpu */ }
    }
  } catch { /* no drm */ }
  const biggest = Math.max(0, ...amdVram);
  for (const line of lspci.split('\n').filter(l => /VGA|3D controller|Display controller/i.test(l))) {
    const full = line.replace(/^.*?:\s.*?:\s*/, '').replace(/\(rev.*?\)/, '');
    const vendor = /nvidia/i.test(full) ? 'NVIDIA' : /amd|ati /i.test(full) ? 'AMD' : /intel/i.test(full) ? 'Intel' : '';
    // lspci lists chip families ("Radeon RX 7900 XT/7900 XTX"); the marketing name is in brackets.
    const marketing = full.match(/\[([^\]]*(?:Radeon|GeForce|Arc|RTX|GTX|Tesla|Quadro)[^\]]*)\]/i)?.[1]?.split('/')[0] || full;
    const name = cleanName(`${vendor} ${marketing}`);
    const vram = vendor === 'AMD' ? biggest : 0;
    if (!vendor) continue;
    if (isIntegrated(name) || (vendor === 'AMD' && !lookupGpu(name) && biggest < 3)) hw.integrated.push(name);
    else { const g = makeGpu(name, vram); if (g.vram) hw.gpus.push(g); }
  }
}

/** Apply "what if" flags on top of the detected machine. */
export function override(hw, { ram, vram, gpu }) {
  if (ram == null && vram == null && gpu == null) return hw;
  if (ram != null) ram *= GIB;
  const nominal = vram;
  if (vram != null) vram *= GIB;
  const out = { ...hw, simulated: true, ram: { ...hw.ram } };
  if (ram != null) { out.ram.total = ram; out.ram.free = null; }
  if (gpu != null && /^none$/i.test(gpu)) out.gpus = [];
  else if (gpu != null) {
    const g = makeGpu(gpu, vram);
    if (!g.vram) throw new Error(`I don't know the GPU "${gpu}". Add its memory size, for example: --gpu "${gpu}" --vram 16`);
    out.gpus = [g];
  } else if (vram != null) {
    out.gpus = vram > 0 ? [hw.gpus[0] ? { ...hw.gpus[0], vram } : { name: `Generic ${nominal} GB GPU`, vram, bandwidth: guessBandwidth(vram), guessed: true }] : [];
  }
  if (out.gpus.length) out.unified = false;
  return out;
}

/** "Windows 11 Pro", "macOS 26", "Ubuntu 24.04 LTS" rather than kernel versions. */
export function osName(platform = process.platform, release = os.release(), version = os.version()) {
  if (platform === 'win32') return /^Windows/.test(version) ? version : 'Windows';
  if (platform === 'darwin') { const n = parseInt(release, 10); return n >= 20 ? `macOS ${n >= 25 ? n + 1 : n - 9}` : 'macOS'; }
  try { return fs.readFileSync('/etc/os-release', 'utf8').match(/^PRETTY_NAME="?([^"\n]+)/m)?.[1] || 'Linux'; } catch { return platform === 'linux' ? 'Linux' : platform; }
}
