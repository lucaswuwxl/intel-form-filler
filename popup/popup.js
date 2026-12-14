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

  function loadShortcut() {
    chrome.commands.getAll(function(cmds) {
      var fillCmd = cmds.find(function(c) { return c.name === 'ai-fill'; });
      if (fillCmd && fillCmd.shortcut) {
        var keys = fillCmd.shortcut.split('+');
        var html = keys.map(function(k) { return '<kbd>' + k.trim() + '</kbd>'; }).join(' + ');
        var el = document.getElementById('shortcutKeys');
        if (el) el.innerHTML = html;
      }
    });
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

    chrome.storage.sync.get(['apiEndpoint', 'apiProvider'], (d2) => {
      chrome.storage.local.get(['profile', 'apiKey'], (lp) => {
        var localProvider = ['ollama', 'lmstudio', 'llamacpp', 'vllm', 'local'].indexOf(String(d2.apiProvider || '')) !== -1;
        const hasApi = !!(d2.apiEndpoint && (lp.apiKey || localProvider));
        as.textContent = hasApi ? (localProvider ? '本地模型' : '已配置') : '未配置';
        as.className = hasApi ? '' : 'muted';
        const profile = lp.profile || {};
        const count = Object.values(profile).filter(v => v).length;
        pf.textContent = count + ' 个字段';
      });
      var proBadge = document.getElementById('proBadge');
      chrome.storage.sync.get(['licenseActive'], function(d) {
        proBadge.style.display = d.licenseActive ? 'inline' : 'none';
      });
    });
  }

  refresh();

  tb.addEventListener('click', () => {
    chrome.storage.sync.get(['enabled'], (data) => {
      chrome.storage.sync.set({ enabled: data.enabled === false }, refresh);
    });
  });

  document.getElementById('shortcutLink').addEventListener('click', function(e) { e.preventDefault(); chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }); });
  ob.addEventListener('click', () => {
    chrome.runtime.openOptionsPage();
  });
});
