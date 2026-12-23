'use strict';

document.addEventListener('DOMContentLoaded', () => {
  const d = document.getElementById('statusDot');
  const t = document.getElementById('statusText');
  const u = document.getElementById('usageText');
  const tb = document.getElementById('toggleBtn');
  const ob = document.getElementById('optionsBtn');
  const ps = document.getElementById('previewStatus');
  const as = document.getElementById('apiStatus');
  const pf = document.getElementById('profileStatus');

  function renderShortcut(state) {
    var keysEl = document.getElementById('shortcutKeys');
    var warnEl = document.getElementById('shortcutWarn');
    var warnText = document.getElementById('shortcutWarnText');
    var primary = state && state.primary ? String(state.primary) : '';
    if (primary) {
      var keys = primary.split('+');
      if (keysEl) {
        keysEl.innerHTML = keys.map(function(k) { return '<kbd>' + k.trim() + '</kbd>'; }).join(' + ');
        keysEl.style.display = 'flex';
      }
      if (warnEl) warnEl.hidden = true;
      return;
    }
    // 没绑上：不要继续显示一个按了没反应的假快捷键
    if (keysEl) {
      keysEl.innerHTML = '';
      keysEl.style.display = 'none';
    }
    if (warnEl) warnEl.hidden = false;
    if (warnText) warnText.textContent = '快捷键未设置：默认键 Ctrl+Shift+X / Alt+Shift+F 可能被其他扩展占用';
  }

  function loadShortcut() {
    // 以后台读到的真实绑定为准（Chrome 只在安装时尝试绑定 suggested_key，撞车就留空）
    try {
      chrome.runtime.sendMessage({ type: 'getShortcutState' }, function(res) {
        if (chrome.runtime.lastError) return;
        if (res && res.state) { renderShortcut(res.state); return; }
        chrome.storage.local.get(['shortcutState'], function(d) { renderShortcut(d && d.shortcutState); });
      });
    } catch (e) {
      chrome.storage.local.get(['shortcutState'], function(d) { renderShortcut(d && d.shortcutState); });
    }
  }

  function refresh() {
    loadShortcut();
    var shortcutEl = document.querySelector('.shortcut-hint');
    if (shortcutEl) shortcutEl.title = '修改快捷键后需刷新已打开的页面才能生效';
    chrome.runtime.sendMessage({ type: 'getStatus' }, (data) => {
      if (data.enabled) {
        d.classList.remove('disabled');
        t.textContent = '已启用';
        tb.textContent = '暂停';
        tb.classList.add('btn-primary');
      } else {
        d.classList.add('disabled');
        t.textContent = '已暂停';
        tb.textContent = '启用';
        tb.classList.remove('btn-primary');
      }
      u.textContent = (data.dailyCount || 0) + ' 次';
      ps.textContent = data.previewMode ? '开启' : '关闭';
      var aiQ = document.getElementById('aiQuotaText');
      if (aiQ) aiQ.textContent = data.licenseActive ? '不限' : ((data.aiTotalUsage || 0) + ' / 10');
      var cq = document.getElementById('customQuotaText');
      if (cq) {
        var customLimit = data.customFieldLimit || (data.licenseActive ? 100 : 5);
        cq.textContent = Math.min(data.customFieldCount || 0, customLimit) + ' / ' + customLimit;
      }
    });

    chrome.storage.local.get(['profile'], (lp) => {
      const profile = lp.profile || {};
      const count = Object.values(profile).filter(v => v).length;
      pf.textContent = count + ' 个字段';
    });
    // AI 配置状态统一由后台判定（本地模型不需要 Key）
    try {
      chrome.runtime.sendMessage({ type: 'aiConfigStatus' }, (res) => {
        const st = res && res.status;
        const ready = !!(st && st.ready);
        as.textContent = ready ? (st.isLocal ? '本地模型' : '已配置') : '未配置';
        as.className = ready ? '' : 'muted';
      });
    } catch (e) {
      as.textContent = '未配置';
    }
    var proBadge = document.getElementById('proBadge');
    chrome.storage.sync.get(['licenseActive'], function(d) {
      proBadge.style.display = d.licenseActive ? 'inline' : 'none';
    });
  }

  refresh();

  // 后台每次刷新绑定都会写 shortcutState：弹窗开着时也实时更新，
  // 用户在 shortcuts 页面改完键位，回弹窗就能看到真实结果
  if (chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener(function(changes, area) {
      if (area === 'local' && changes.shortcutState) renderShortcut(changes.shortcutState.newValue);
    });
  }

  tb.addEventListener('click', () => {
    chrome.storage.sync.get(['enabled'], (data) => {
      chrome.storage.sync.set({ enabled: data.enabled === false }, refresh);
    });
  });

  document.getElementById('shortcutLink').addEventListener('click', function(e) { e.preventDefault(); chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }); });
  var warnLink = document.getElementById('shortcutWarnLink');
  if (warnLink) {
    warnLink.addEventListener('click', function(e) {
      e.preventDefault();
      chrome.tabs.create({ url: 'chrome://extensions/shortcuts' });
    });
  }
  ob.addEventListener('click', () => {
    chrome.runtime.openOptionsPage();
  });
});
