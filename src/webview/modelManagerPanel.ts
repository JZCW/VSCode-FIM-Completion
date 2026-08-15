import * as vscode from 'vscode';
import { FimProvider } from '../provider/fimProvider';
import { ModelConfig } from '../config/fimConfig';

/** 单例面板：重复打开时复用并聚焦。 */
let currentPanel: vscode.WebviewPanel | undefined;
let currentPanelDisposed = true;

type PanelMessage =
  | { type: 'getState' }
  | { type: 'addModel'; model: ModelConfig }
  | { type: 'updateModel'; model: ModelConfig }
  | { type: 'deleteModel'; id: string }
  | { type: 'setActiveModel'; id: string }
  | { type: 'setActiveNesModel'; id: string }
  | { type: 'setModelKey'; id: string; key: string }
  | { type: 'testConnection'; id: string };

/**
 * 模型管理 Webview 面板：端点 + 模型 + 密钥一处管理，支持 FIM/NES 两条路由
 * 各激活一个模型（为将来的多模型选择铺路）。密钥经 provider 存 SecretStorage。
 */
export function openModelManager(provider: FimProvider): void {
  if (currentPanel && !currentPanelDisposed) {
    currentPanel.reveal(vscode.ViewColumn.Active);
    return;
  }

  const panel = vscode.window.createWebviewPanel(
    'fimModelManager',
    'FIM 模型管理',
    vscode.ViewColumn.Active,
    { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [] }
  );
  currentPanel = panel;
  currentPanelDisposed = false;
  panel.webview.html = buildHtml(createNonce());

  panel.webview.onDidReceiveMessage((message: PanelMessage) => {
    void handleMessage(provider, panel, message).catch((error) => {
      // saveModels 等抛出时不能让错误静默丢失——回传 webview 显示。
      const text = error instanceof Error ? error.message : String(error);
      void panel.webview.postMessage({ type: 'error', message: text });
    });
  });

  panel.onDidDispose(() => {
    if (currentPanel === panel) {
      currentPanel = undefined;
      currentPanelDisposed = true;
    }
  });
}

function createNonce(): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let nonce = '';
  for (let i = 0; i < 32; i++) {
    nonce += chars[Math.floor(Math.random() * chars.length)];
  }
  return nonce;
}

async function handleMessage(
  provider: FimProvider,
  panel: vscode.WebviewPanel,
  message: PanelMessage
): Promise<void> {
  const post = (data: unknown) => panel.webview.postMessage(data);
  switch (message.type) {
    case 'getState':
      postState(provider, panel);
      break;
    case 'addModel':
      if (provider.getModels().some((m) => m.id === message.model.id)) {
        await post({ type: 'error', message: `模型 ID 已存在：${message.model.id}` });
        return;
      }
      await provider.saveModels([...provider.getModels(), message.model]);
      postState(provider, panel);
      break;
    case 'updateModel':
      await provider.saveModels(
        provider
          .getModels()
          .map((m) => (m.id === message.model.id ? message.model : m))
      );
      postState(provider, panel);
      break;
    case 'deleteModel':
      await provider.saveModels(
        provider.getModels().filter((m) => m.id !== message.id)
      );
      postState(provider, panel);
      break;
    case 'setActiveModel':
      await provider.setActiveModel(message.id);
      postState(provider, panel);
      break;
    case 'setActiveNesModel':
      await provider.setActiveNesModel(message.id);
      postState(provider, panel);
      break;
    case 'setModelKey':
      await provider.setModelKey(message.id, message.key);
      postState(provider, panel);
      break;
    case 'testConnection': {
      const result = await provider.testModelConnection(message.id);
      await post({ type: 'testResult', id: message.id, ...result });
      break;
    }
  }
}

function postState(
  provider: FimProvider,
  panel: vscode.WebviewPanel
): void {
  const modelKeys: Record<string, boolean> = {};
  for (const m of provider.getModels()) {
    modelKeys[m.id] = provider.getModelKey(m.id).length > 0;
  }
  void panel.webview.postMessage({
    type: 'state',
    models: provider.getModels(),
    activeModel: provider.getActiveModelId(),
    activeNesModel: provider.getActiveNesModelId(),
    modelKeys,
  });
}

function buildHtml(nonce: string): string {
  return /* html */ `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta http-equiv="Content-Security-Policy"
      content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';" />
<style>
  :root { color-scheme: light dark; }
  * { box-sizing: border-box; }
  body { font-family: var(--vscode-font-family); font-size: 13px; color: var(--vscode-foreground); margin: 0; padding: 16px 20px; }
  h1 { font-size: 16px; margin: 0 0 4px; }
  .muted { color: var(--vscode-descriptionForeground); margin: 0 0 14px; }
  section { margin-bottom: 20px; }
  .card { border: 1px solid var(--vscode-panel-border); border-radius: 6px; padding: 10px 12px; margin-bottom: 10px; background: var(--vscode-editorWidget-background); }
  .row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
  .grow { flex: 1; min-width: 0; }
  .badge { font-size: 11px; padding: 1px 8px; border-radius: 10px; background: var(--vscode-badge-background); color: var(--vscode-badge-foreground); }
  label { display: block; margin: 8px 0 2px; font-size: 12px; color: var(--vscode-descriptionForeground); }
  input, select { width: 100%; padding: 4px 8px; background: var(--vscode-input-background); color: var(--vscode-input-foreground); border: 1px solid var(--vscode-input-border, transparent); border-radius: 3px; }
  button { padding: 4px 12px; border: 1px solid var(--vscode-button-border, transparent); border-radius: 3px; background: var(--vscode-button-background); color: var(--vscode-button-foreground); cursor: pointer; }
  button.secondary { background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); }
  button.danger { background: transparent; color: var(--vscode-errorForeground); border-color: var(--vscode-errorForeground); }
  button.link { background: none; color: var(--vscode-textLink-foreground); border: none; padding: 0; }
  .keyrow { display: flex; gap: 8px; align-items: center; }
  .keyrow input { flex: 1; }
  .actions { display: flex; gap: 6px; margin-top: 8px; }
  .hint { font-size: 12px; color: var(--vscode-descriptionForeground); }
  .status { font-size: 12px; margin-top: 4px; min-height: 16px; }
  .ok { color: var(--vscode-testing-iconPassed, #4ec9b0); }
  .err { color: var(--vscode-errorForeground); }
  .toast { position: fixed; top: 12px; right: 16px; padding: 6px 12px; font-size: 12px; border-radius: 4px; background: var(--vscode-notifications-background); border: 1px solid var(--vscode-panel-border); box-shadow: 0 2px 8px rgba(0,0,0,.25); z-index: 10; }
  .toast.ok { color: var(--vscode-testing-iconPassed, #4ec9b0); }
  .toast.err { color: var(--vscode-errorForeground); }
</style>
</head>
<body>
  <div id="toast" class="toast" hidden></div>
  <h1>FIM 模型管理</h1>
  <p class="muted">配置端点/模型/密钥，并选择 FIM 与 NES 路由各自激活的模型。密钥存于 VS Code 安全存储。</p>

  <section>
    <div class="card">
      <div class="row">
        <div class="grow"><label for="fimActive">FIM 路由（幽灵文本）</label>
          <select id="fimActive"></select></div>
        <div class="grow"><label for="nesActive">NES 路由（chat）</label>
          <select id="nesActive"></select></div>
      </div>
    </div>
  </section>

  <section>
    <div class="row" style="justify-content:space-between;">
      <h2 style="font-size:14px; margin:0;">模型列表</h2>
      <button id="addBtn">＋ 添加模型</button>
    </div>
    <div id="models"></div>
  </section>

  <section id="editor" hidden>
    <h2 style="font-size:14px; margin:0 0 8px;" id="editorTitle">添加模型</h2>
    <div class="card">
      <label for="mLabel">显示名</label><input id="mLabel" placeholder="如：DeepSeek FIM" />
      <label for="mBaseUrl">Base URL</label><input id="mBaseUrl" placeholder="https://api.deepseek.com" />
      <label for="mModel">模型 ID</label><input id="mModel" placeholder="deepseek-coder" />
      <div class="actions">
        <button id="saveBtn">保存</button>
        <button class="secondary" id="cancelBtn">取消</button>
      </div>
      <div class="status err" id="editorError"></div>
    </div>
  </section>

  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
    let state = null;
    let editingId = null;
    let pendingSave = false;
    let toastTimer = null;

    const $ = (id) => document.getElementById(id);
    const el = (tag, cls, text) => {
      const n = document.createElement(tag);
      if (cls) n.className = cls;
      if (text !== undefined) n.textContent = text;
      return n;
    };

    function showToast(text, ok) {
      const t = $('toast');
      t.textContent = text;
      t.className = 'toast ' + (ok ? 'ok' : 'err');
      t.hidden = false;
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => { t.hidden = true; }, 2500);
    }

    function fillSelect(sel, options, current) {
      sel.innerHTML = '';
      for (const id of options) {
        const o = document.createElement('option');
        o.value = id;
        o.textContent = id;
        sel.appendChild(o);
      }
      if (current) sel.value = current;
    }

    function modelLabel(model) {
      const keyMark = (state && state.modelKeys && state.modelKeys[model.id]) ? ' · 密钥已设' : ' · 未设密钥';
      return (model.label || model.model) + keyMark;
    }

    function render() {
      if (!state) return;
      fillSelect($('fimActive'), state.models.map(m => m.id), state.activeModel);
      fillSelect($('nesActive'), state.models.map(m => m.id), state.activeNesModel);

      const wrap = $('models');
      wrap.innerHTML = '';
      if (state.models.length === 0) {
        wrap.appendChild(el('p', 'hint', '尚无模型。点击“添加模型”创建。'));
        return;
      }
      for (const m of state.models) {
        const card = el('div', 'card');
        const badges = [];
        if (m.id === state.activeModel) badges.push('FIM');
        if (m.id === state.activeNesModel) badges.push('NES');
        const head = el('div', 'row');
        head.appendChild(el('strong', 'grow', modelLabel(m)));
        for (const b of badges) head.appendChild(el('span', 'badge', b));
        card.appendChild(head);

        card.appendChild(el('div', 'hint', m.baseUrl + ' · ' + m.model));

        const keyRow = el('div', 'keyrow');
        const keyInput = el('input');
        keyInput.type = 'password';
        keyInput.placeholder = state.modelKeys[m.id] ? '密钥已设置（输入以更新）' : 'API Key（输入以保存）';
        const keyBtn = el('button', 'secondary', '保存密钥');
        keyBtn.addEventListener('click', () => {
          vscode.postMessage({ type: 'setModelKey', id: m.id, key: keyInput.value });
        });
        keyRow.appendChild(keyInput);
        keyRow.appendChild(keyBtn);
        card.appendChild(keyRow);

        const actions = el('div', 'actions');
        const editBtn = el('button', 'secondary', '编辑');
        editBtn.addEventListener('click', () => startEdit(m));
        const testBtn = el('button', 'secondary', '测试连接');
        testBtn.addEventListener('click', () => {
          const st = card.appendChild(el('div', 'status hint', '测试中…'));
          vscode.postMessage({ type: 'testConnection', id: m.id });
        });
        const delBtn = el('button', 'danger', '删除');
        delBtn.addEventListener('click', () => {
          if (confirm('删除模型“' + (m.label || m.model) + '”？')) {
            vscode.postMessage({ type: 'deleteModel', id: m.id });
          }
        });
        actions.appendChild(editBtn);
        actions.appendChild(testBtn);
        actions.appendChild(delBtn);
        card.appendChild(actions);

        const st = el('div', 'status');
        st.id = 'st-' + m.id;
        card.appendChild(st);
        wrap.appendChild(card);
      }
    }

    function startEdit(m) {
      editingId = m ? m.id : null;
      $('editorTitle').textContent = m ? '编辑模型' : '添加模型';
      $('mLabel').value = m ? m.label : '';
      $('mBaseUrl').value = m ? m.baseUrl : '';
      $('mModel').value = m ? m.model : '';
      $('editorError').textContent = '';
      $('editor').hidden = false;
    }

    function collectModel() {
      const baseUrl = $('mBaseUrl').value.trim();
      const model = $('mModel').value.trim();
      const label = $('mLabel').value.trim() || model;
      const err = $('editorError');
      if (!baseUrl) { err.textContent = 'Base URL 不能为空'; return null; }
      if (!model) { err.textContent = '模型 ID 不能为空'; return null; }
      return {
        id: editingId || ('m-' + Date.now().toString(36)),
        label, baseUrl, model,
      };
    }

    $('addBtn').addEventListener('click', () => startEdit(null));
    $('cancelBtn').addEventListener('click', () => {
      pendingSave = false;
      $('editor').hidden = true;
    });
    $('saveBtn').addEventListener('click', () => {
      const model = collectModel();
      if (!model) return;
      // 等扩展回包再收尾：成功（state）关闭编辑器并提示；失败（error）留在编辑器内。
      pendingSave = true;
      $('editorError').textContent = '';
      vscode.postMessage({ type: editingId ? 'updateModel' : 'addModel', model });
    });
    $('fimActive').addEventListener('change', (e) => vscode.postMessage({ type: 'setActiveModel', id: e.target.value }));
    $('nesActive').addEventListener('change', (e) => vscode.postMessage({ type: 'setActiveNesModel', id: e.target.value }));

    window.addEventListener('message', (event) => {
      const msg = event.data;
      if (msg.type === 'state') {
        state = msg;
        render();
        if (pendingSave) {
          pendingSave = false;
          $('editor').hidden = true;
          showToast('已保存 ✓', true);
        }
      } else if (msg.type === 'testResult') {
        const st = document.getElementById('st-' + msg.id);
        if (st) {
          st.className = 'status ' + (msg.ok ? 'ok' : 'err');
          st.textContent = (msg.ok ? '✓ ' : '✗ ') + msg.message;
        }
      } else if (msg.type === 'error') {
        pendingSave = false;
        $('editorError').textContent = msg.message;
        showToast('保存失败', false);
      }
    });

    vscode.postMessage({ type: 'getState' });
  </script>
</body>
</html>`;
}
