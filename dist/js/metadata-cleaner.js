const MAX_FILE = 64 * 1024 * 1024;
const MAX_RESULTS = 256 * 1024 * 1024;
const MAX_ENTRIES = 100;
const PROCESS_TIMEOUT = 120000;

export function initMetadataCleaner({ notify = () => {} } = {}) {
  const root = document.querySelector('#metadataPanel');
  if (!root || root.dataset.initialized === 'true') return;
  root.dataset.initialized = 'true';

  const $ = (selector) => root.querySelector(selector);
  const list = $('#metadataList');
  const pick = $('#metadataPick');
  const input = $('#metadataFiles');
  const drop = $('#metadataDrop');
  const zip = $('#metadataZip');
  const clear = $('#metadataClear');
  const entries = [];
  const names = new Set();
  let busy = false;
  let totalBytes = 0;
  let worker = null;

  const size = (bytes) => bytes < 1024 * 1024
    ? `${(bytes / 1024).toFixed(1)} KB`
    : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

  function warning(message) {
    const element = $('#metadataWarning');
    element.textContent = message;
    element.hidden = !message;
  }

  function supports() {
    return !!(window.Worker && window.CompressionStream && window.DecompressionStream && window.OffscreenCanvas && window.createImageBitmap);
  }

  function sync() {
    const good = entries.filter((entry) => entry.blob).length;
    const failed = entries.length - good;
    $('#metadataCount').textContent = String(entries.length);
    $('#metadataSuccess').textContent = String(good);
    $('#metadataFailure').textContent = String(failed);
    zip.disabled = busy || !good;
    clear.disabled = busy || !entries.length;
    pick.disabled = busy || !supports();
    input.disabled = busy;
    $('#metadataEmpty').hidden = !!entries.length;
  }

  function outputName(name) {
    const stem = name.replace(/\.[^.]+$/, '').replace(/[\x00-\x1f<>:"/\\|?*]/g, '_').slice(0, 100) || 'image';
    let suffix = 0;
    let output = `${stem}_clean.png`;
    while (names.has(output.toLowerCase())) output = `${stem}_clean_${++suffix}.png`;
    names.add(output.toLowerCase());
    return output;
  }

  function startWorker() {
    if (worker) return;
    worker = new Worker(new URL('./image-cleaner-worker.js', import.meta.url));
  }

  function process(buffer) {
    return new Promise((resolve, reject) => {
      startWorker();
      const timeout = setTimeout(() => {
        worker.terminate();
        worker = null;
        reject(new Error('처리 시간이 초과되었습니다. 더 작은 이미지로 다시 시도해 주세요.'));
      }, PROCESS_TIMEOUT);
      worker.onmessage = (event) => {
        clearTimeout(timeout);
        event.data.ok ? resolve(event.data) : reject(new Error(event.data.error));
      };
      worker.onerror = () => {
        clearTimeout(timeout);
        worker.terminate();
        worker = null;
        reject(new Error('이미지 처리 기능을 시작하지 못했습니다. 최신 Edge 또는 Chrome에서 열어 주세요.'));
      };
      worker.postMessage(buffer, [buffer]);
    });
  }

  function createRow(file) {
    const item = document.createElement('li');
    item.className = 'metadata-result-row';
    const icon = document.createElement('span');
    icon.className = 'metadata-thumb metadata-placeholder';
    icon.textContent = 'IMG';
    const info = document.createElement('div');
    info.className = 'metadata-file-info';
    const name = document.createElement('div');
    name.className = 'metadata-file-name';
    name.textContent = file.name;
    const detail = document.createElement('div');
    detail.className = 'metadata-file-detail';
    detail.textContent = '처리 중…';
    const action = document.createElement('span');
    action.className = 'metadata-file-state';
    action.textContent = '대기';
    info.append(name, detail);
    item.append(icon, info, action);
    list.append(item);
    const entry = { item, icon, detail, action, name: file.name };
    entries.push(entry);
    return entry;
  }

  async function addFiles(fileList) {
    if (busy) return;
    if (!supports()) {
      warning('최신 Edge 또는 Chrome에서 열어 주세요. 필요한 이미지 처리 기능이 없습니다.');
      return;
    }
    warning('');
    const files = Array.from(fileList);
    if (!files.length) return;
    if (entries.length + files.length > MAX_ENTRIES) {
      warning('한 목록에 100개까지 처리할 수 있습니다. 결과를 저장하고 목록을 비운 뒤 다시 추가해 주세요.');
      return;
    }
    busy = true;
    sync();
    const progress = $('#metadataProgress');
    progress.hidden = false;
    progress.max = files.length;
    progress.value = 0;
    for (let index = 0; index < files.length; index += 1) {
      const file = files[index];
      const entry = createRow(file);
      sync();
      $('#metadataStatus').textContent = `${index + 1} / ${files.length}개 처리 중 · ${file.name}`;
      try {
        if (file.size > MAX_FILE) throw new Error('파일 하나당 64MB까지 지원합니다.');
        if (totalBytes >= MAX_RESULTS) throw new Error('결과 보관 용량이 찼습니다. 완료 파일을 저장하고 목록을 비워 주세요.');
        const result = await process(await file.arrayBuffer());
        if (totalBytes + result.buffer.byteLength > MAX_RESULTS) throw new Error('결과 합계가 256MB를 넘습니다. 완료 파일을 저장하고 목록을 비운 뒤 이 파일을 다시 처리해 주세요.');
        entry.blob = new Blob([result.buffer], { type: 'image/png' });
        entry.crc = result.crc;
        entry.output = outputName(file.name);
        entry.url = URL.createObjectURL(entry.blob);
        totalBytes += entry.blob.size;
        const image = document.createElement('img');
        image.className = 'metadata-thumb';
        image.alt = '';
        image.src = entry.url;
        image.loading = 'lazy';
        entry.icon.replaceWith(image);
        entry.detail.textContent = `${result.width} × ${result.height} · ${size(entry.blob.size)}${result.note ? ` · ${result.note}` : ''}`;
        const link = document.createElement('a');
        link.className = 'metadata-save';
        link.href = entry.url;
        link.download = entry.output;
        link.textContent = '저장';
        link.setAttribute('aria-label', `${entry.output} 저장`);
        entry.action.replaceWith(link);
      } catch (error) {
        entry.item.classList.add('error');
        entry.detail.textContent = error.message || '이미지를 읽지 못했습니다.';
        entry.action.textContent = '실패';
      }
      progress.value = index + 1;
    }
    busy = false;
    const good = entries.filter((entry) => entry.blob).length;
    const failed = entries.length - good;
    $('#metadataStatus').textContent = `완료 ${good}개${failed ? ` · 실패 ${failed}개` : ''} · 원본 변경 없음`;
    progress.hidden = true;
    input.value = '';
    sync();
  }

  function zipBlob(results) {
    const locals = [];
    const central = [];
    const encoder = new TextEncoder();
    let offset = 0;
    let centralSize = 0;
    for (const result of results) {
      const name = encoder.encode(result.output);
      const local = new Uint8Array(30 + name.length);
      const localView = new DataView(local.buffer);
      localView.setUint32(0, 0x04034b50, true);
      localView.setUint16(4, 20, true);
      localView.setUint16(6, 0x800, true);
      localView.setUint16(12, 33, true);
      localView.setUint32(14, result.crc, true);
      localView.setUint32(18, result.blob.size, true);
      localView.setUint32(22, result.blob.size, true);
      localView.setUint16(26, name.length, true);
      local.set(name, 30);
      const header = new Uint8Array(46 + name.length);
      const centralView = new DataView(header.buffer);
      centralView.setUint32(0, 0x02014b50, true);
      centralView.setUint16(4, 20, true);
      centralView.setUint16(6, 20, true);
      centralView.setUint16(8, 0x800, true);
      centralView.setUint16(14, 33, true);
      centralView.setUint32(16, result.crc, true);
      centralView.setUint32(20, result.blob.size, true);
      centralView.setUint32(24, result.blob.size, true);
      centralView.setUint16(28, name.length, true);
      centralView.setUint32(42, offset, true);
      header.set(name, 46);
      locals.push(local, result.blob);
      central.push(header);
      centralSize += header.length;
      offset += local.length + result.blob.size;
    }
    const end = new Uint8Array(22);
    const endView = new DataView(end.buffer);
    endView.setUint32(0, 0x06054b50, true);
    endView.setUint16(8, results.length, true);
    endView.setUint16(10, results.length, true);
    endView.setUint32(12, centralSize, true);
    endView.setUint32(16, offset, true);
    return new Blob([...locals, ...central, end], { type: 'application/zip' });
  }

  pick.addEventListener('click', (event) => { event.stopPropagation(); input.click(); });
  input.addEventListener('change', () => addFiles(input.files));
  drop.addEventListener('click', () => { if (!busy) input.click(); });
  drop.addEventListener('keydown', (event) => { if (!busy && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); input.click(); } });
  document.addEventListener('dragover', (event) => event.preventDefault());
  document.addEventListener('drop', (event) => event.preventDefault());
  drop.addEventListener('dragover', (event) => { event.preventDefault(); if (!busy) drop.classList.add('dragover'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('dragover'));
  drop.addEventListener('drop', (event) => { event.preventDefault(); drop.classList.remove('dragover'); addFiles(event.dataTransfer.files); });
  clear.addEventListener('click', () => {
    if (busy) return;
    for (const entry of entries) if (entry.url) URL.revokeObjectURL(entry.url);
    entries.length = 0;
    names.clear();
    totalBytes = 0;
    list.replaceChildren();
    warning('');
    $('#metadataStatus').textContent = '이미지를 선택하면 자동으로 처리합니다.';
    sync();
    notify('처리 목록을 비웠습니다.');
  });
  zip.addEventListener('click', () => {
    if (busy) return;
    const results = entries.filter((entry) => entry.blob);
    if (!results.length) return;
    try {
      const url = URL.createObjectURL(zipBlob(results));
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = 'Textkit_clean_images.zip';
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      notify('ZIP 저장을 시작했습니다.');
    } catch {
      warning('ZIP 파일을 만들지 못했습니다. 파일별 저장 버튼을 이용해 주세요.');
    }
  });
  window.addEventListener('beforeunload', (event) => { if (busy) { event.preventDefault(); event.returnValue = ''; } });
  if (!supports()) warning('최신 Edge 또는 Chrome에서 열어 주세요. 필요한 이미지 처리 기능이 없습니다.');
  sync();
}

