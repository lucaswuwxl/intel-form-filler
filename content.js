// ===== AI Form Filler Content Script =====
(() => {
  'use strict';

  const CONTENT_INSTANCE_KEY = '__AI_FORM_FILLER_CONTENT_LOADED__';
  if (window[CONTENT_INSTANCE_KEY]) return;
  window[CONTENT_INSTANCE_KEY] = true;

  let currentBtn = null;
  let activeForm = null;
  let hideTimer = null;
  var attachedContainers = new WeakSet();
  let isEnabled = true;
  let dailyCount = 0;
  let previewMode = true;
  let inlineSuggestSetting = false;
  let inlineSuggestEnabled = false;
  let settingsLoaded = false;
  let licenseActive = false;
  let aiTotalUsage = 0;
  let lastRightClickedField = null;
  let fillLoadingOverlay = null;
  // 快捷键的目标锚点：只认光标（activeElement / 近期 focus），不认 DOM 顺序与 hover
  let lastFocusedInput = null;
  let lastFocusAt = 0;
  let lastPointer = { x: 0, y: 0, at: 0 };
  let lastWarmAskAt = 0;
  let lastFillSnapshot = null;
  let formPickerEl = null;
  let formPickerIndex = 0;
  let activePreviewCleanup = null;
  const FREE_AI_TOTAL_LIMIT = 10;
  const CUSTOM_PROFILE_FIELD_LIMIT = 100;
  const INLINE_SUGGEST_DELAY_MS = 1000;
  const DEFAULT_PROFILE_KEYS = ['name', 'email', 'phone', 'company', 'position', 'address', 'website', 'wechat'];
  const FIELD_SELECTOR = 'input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="reset"]):not([type="image"]):not([type="file"]), textarea, select, [contenteditable="true"], [contenteditable="plaintext-only"]';
  // Generic DOM hints for survey/quiz engines. These are semantic markers
  // (question-ish containers and title-ish elements), not per-site selectors.
  const SURVEY_NODE_SELECTOR = '.question, .survey-item, .survey-question, .que, .quiz-question, .exam-question, .qz-question, fieldset, [class*="question"], [class*="survey-item"], [class*="quiz-question"], [class*="exam-question"]';
  const SURVEY_TITLE_SELECTOR = '.question-title, .question__title, .question-head, .survey-question__title, legend, [role="heading"], [class*="question-title"], [class*="question-head"]';
  const LONG_TITLE_LIMIT = 36;

  function loadSettings() {
    chrome.storage.sync.get(
      ['enabled', 'totalCount', 'previewMode', 'inlineSuggest', 'licenseActive', 'aiTotalUsage'],
      (data) => {
        isEnabled = data.enabled !== false;
        previewMode = data.previewMode !== false;
        inlineSuggestSetting = data.inlineSuggest === true;
        dailyCount = data.totalCount || 0;
        licenseActive = data.licenseActive === true;
        inlineSuggestEnabled = inlineSuggestSetting && licenseActive;
        aiTotalUsage = data.aiTotalUsage || 0;
        settingsLoaded = true;
        rescheduleInlineSuggestForActiveElement();
      }
    );
  }
  loadSettings();

  chrome.storage.onChanged.addListener((changes) => {
    if (changes.enabled) isEnabled = changes.enabled.newValue !== false;
    
    
    if (changes.previewMode) previewMode = changes.previewMode.newValue !== false;
    if (changes.inlineSuggest) inlineSuggestSetting = changes.inlineSuggest.newValue === true;
    if (changes.licenseActive) licenseActive = changes.licenseActive.newValue === true;
    if (changes.inlineSuggest || changes.licenseActive) inlineSuggestEnabled = inlineSuggestSetting && licenseActive;
    if (changes.inlineSuggest || changes.licenseActive || changes.enabled) rescheduleInlineSuggestForActiveElement();
    if (changes.aiTotalUsage) aiTotalUsage = changes.aiTotalUsage.newValue || 0;
  });

  function getAiTotalCount() {
    return aiTotalUsage || 0;
  }

  function fieldTextHint(el, label) {
    var parts = [
      el.type || '',
      el.name || '',
      el.id || '',
      el.placeholder || '',
      el.getAttribute('aria-label') || '',
      el.getAttribute('autocomplete') || '',
      label || '',
    ];
    if (el.labels && el.labels.length) {
      Array.prototype.forEach.call(el.labels, function(l) { parts.push(l.textContent || ''); });
    }
    var nearestLabel = el.closest && el.closest('label');
    if (nearestLabel) parts.push(nearestLabel.textContent || '');
    return parts.join(' ').toLowerCase();
  }

  function isSensitiveField(el, label) {
    if (!el) return false;
    var hint = fieldTextHint(el, label);
    if (/(^|\s)(one-time-code|cc-number|cc-csc|cc-exp|cc-name)(\s|$)/.test(hint)) return true;
    return /验证码|校验码|动态码|信用卡|银行卡|支付密码|交易密码|otp|2fa|mfa|verification code|security code|cvv|cvc|credit card|card number|(^|[\s_-])pin([\s_-]|$)/.test(hint);
  }

  function fieldDescriptorHint(field) {
    if (!field) return '';
    return [
      field.type || '',
      field.name || '',
      field.id || '',
      field.placeholder || '',
      field.label || '',
      field.questionText || '',
    ].join(' ').toLowerCase();
  }

  function isPasswordFieldDescriptor(field) {
    var hint = fieldDescriptorHint(field);
    return !!field && (String(field.type || '').toLowerCase() === 'password' || /密码|口令|password|pwd/.test(hint));
  }

  function isPasswordProfileKey(key) {
    return /密码|口令|password|pwd/.test(String(key || '').toLowerCase());
  }

  function normalizeProfileKey(key) {
    return String(key || '').toLowerCase().replace(/[\s:：*（）()\-_/\\]+/g, '');
  }

  function isSensitiveProfileKey(key) {
    var raw = String(key || '').toLowerCase();
    var norm = normalizeProfileKey(key);
    if (isPasswordProfileKey(key)) return true;
    if (/令牌|密钥|私钥|许可证|激活码|管理员/.test(raw)) return true;
    return /token|secret|apikey|authorization|bearer|license|licence|privatekey|accesskey|admintoken|adminkey/.test(norm);
  }

  function getProfilePasswordValues(profile) {
    return Object.keys(profile || {}).filter(isPasswordProfileKey).map(function(k) {
      var v = profile[k];
      return v === undefined || v === null ? '' : String(v);
    }).filter(function(v) { return v.length > 0; });
  }

  function redactProfileForLog(profile) {
    var copy = {};
    Object.keys(profile || {}).forEach(function(k) {
      copy[k] = isSensitiveProfileKey(k) ? '********' : profile[k];
    });
    return copy;
  }

  function profileWithoutSensitiveValues(profile) {
    var out = {};
    var customCount = 0;
    Object.keys(profile || {}).forEach(function(k) {
      if (isSensitiveProfileKey(k)) return;
      var isDefault = DEFAULT_PROFILE_KEYS.indexOf(k) !== -1;
      if (!isDefault && customCount >= CUSTOM_PROFILE_FIELD_LIMIT) return;
      out[k] = profile[k];
      if (!isDefault) customCount++;
    });
    return out;
  }

  function isDefaultProfileKey(key) {
    return DEFAULT_PROFILE_KEYS.indexOf(key) !== -1;
  }

  function getCustomProfileFieldCount(profile) {
    return Object.keys(profile || {}).filter(function(k) { return !isDefaultProfileKey(k); }).length;
  }

  function canAddProfileKey(profile, key) {
    if (Object.prototype.hasOwnProperty.call(profile || {}, key)) return true;
    if (isDefaultProfileKey(key)) return true;
    return getCustomProfileFieldCount(profile) < CUSTOM_PROFILE_FIELD_LIMIT;
  }

  function getPasswordValueForField(field, profile) {
    var entries = Object.keys(profile || {}).filter(isPasswordProfileKey).map(function(k) {
      return { key: k, normKey: normalizeFieldKey(k), value: profile[k] };
    }).filter(function(e) {
      return e.value !== undefined && e.value !== null && String(e.value).length > 0;
    });
    if (!entries.length) return '';
    var fieldHint = normalizeFieldKey(fieldDescriptorHint(field));
    var matched = entries.find(function(e) {
      return e.normKey && fieldHint && (fieldHint.indexOf(e.normKey) !== -1 || e.normKey.indexOf(fieldHint) !== -1);
    });
    return String((matched || entries[0]).value);
  }

  function filterPasswordResults(fields, result, profile) {
    var passwordValues = getProfilePasswordValues(profile);
    Object.keys(result || {}).forEach(function(k) {
      var field = findFieldByKey(fields, k);
      if (!isPasswordFieldDescriptor(field)) return;
      var value = result[k];
      var valueStr = value === undefined || value === null ? '' : String(value);
      if (!passwordValues.some(function(pv) { return pv === valueStr; })) {
        delete result[k];
      }
    });
    return result;
  }

  function mergePasswordProfileResults(fields, result, profile) {
    fields.forEach(function(field, i) {
      if (!isPasswordFieldDescriptor(field)) return;
      var value = getPasswordValueForField(field, profile);
      if (value) result[String(i)] = value;
    });
    return result;
  }

  function getSensitiveProfileValues(profile) {
    return Object.keys(profile || {}).filter(isSensitiveProfileKey).map(function(k) {
      var v = profile[k];
      return v === undefined || v === null ? '' : String(v);
    }).filter(function(v) { return v.length > 0; });
  }

  function isSensitiveFieldDescriptor(field) {
    if (!field) return false;
    var hint = fieldDescriptorHint(field);
    var raw = String(hint || '').toLowerCase();
    if (/令牌|密钥|私钥|许可证|激活码|管理员/.test(raw)) return true;
    var norm = normalizeFieldKey(hint);
    return /token|secret|apikey|authorization|bearer|license|licence|privatekey|accesskey|admintoken|adminkey/.test(norm);
  }

  function getSensitiveValueForField(field, profile) {
    var entries = Object.keys(profile || {}).filter(isSensitiveProfileKey).map(function(k) {
      return { key: k, normKey: normalizeFieldKey(k), value: profile[k] };
    }).filter(function(e) {
      return e.value !== undefined && e.value !== null && String(e.value).length > 0;
    });
    if (!entries.length) return '';
    var fieldHint = normalizeFieldKey(fieldDescriptorHint(field));
    if (!fieldHint) return '';
    var matched = entries.find(function(e) {
      return e.normKey && (fieldHint.indexOf(e.normKey) !== -1 || e.normKey.indexOf(fieldHint) !== -1);
    });
    return matched ? String(matched.value) : '';
  }

  function filterSensitiveResults(fields, result, profile) {
    var sensitiveValues = getSensitiveProfileValues(profile);
    Object.keys(result || {}).forEach(function(k) {
      var field = findFieldByKey(fields, k);
      if (!isSensitiveFieldDescriptor(field)) return;
      var value = result[k];
      var valueStr = value === undefined || value === null ? '' : String(value);
      if (!sensitiveValues.some(function(sv) { return sv === valueStr; })) {
        delete result[k];
      }
    });
    return result;
  }

  function mergeSensitiveProfileResults(fields, result, profile) {
    fields.forEach(function(field, i) {
      if (!isSensitiveFieldDescriptor(field)) return;
      var value = getSensitiveValueForField(field, profile);
      if (value) result[String(i)] = value;
    });
    return result;
  }

  // ===== 本地档案匹配（不联网，模型不可用时的降级路径）=====
  const LOCAL_PROVIDER_IDS = ['ollama', 'lmstudio', 'llamacpp', 'vllm', 'local'];
  const LOCAL_HOST_RE = /^(localhost|::1|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)$/i;
  // 档案键 -> 常见表单写法，用于纯本地匹配（不经过模型）
  const PROFILE_KEY_ALIASES = {
    name: ['姓名', '名字', '真实姓名', '联系人', '收货人', 'name', 'fullname', 'realname', 'contactname'],
    email: ['邮箱', '电子邮箱', '电子邮件', '邮件地址', 'email', 'mail'],
    phone: ['手机', '手机号', '手机号码', '电话', '联系电话', '联系方式', 'mobile', 'phone', 'tel', 'telephone'],
    company: ['公司', '公司名称', '单位', '单位名称', '企业', '企业名称', 'company', 'organization', 'employer'],
    position: ['职位', '职务', '岗位', 'position', 'jobtitle', 'title', 'occupation'],
    address: ['地址', '详细地址', '通讯地址', '收货地址', '所在地址', 'address', 'street', 'addr'],
    website: ['网站', '个人网站', '个人主页', '主页', '网址', 'website', 'blog', 'homepage', 'url', 'portfolio'],
    wechat: ['微信', '微信号', 'wechat', 'weixin', 'wx'],
  };

  function isLocalAiProvider(provider) {
    return LOCAL_PROVIDER_IDS.indexOf(String(provider || '').toLowerCase()) !== -1;
  }

  // AI 是否可用统一问后台（background.resolveAiConfig），避免每个功能各写一套 Key 判断
  function getAiConfigStatus() {
    return new Promise(function(resolve) {
      try {
        chrome.runtime.sendMessage({ type: 'aiConfigStatus' }, function(response) {
          if (chrome.runtime.lastError || !response || !response.status) { resolve(null); return; }
          resolve(response.status);
        });
      } catch (e) {
        resolve(null);
      }
    });
  }

  function aiConfigProblemText(status) {
    if (status && status.reasonText) return status.reasonText;
    return '还没有配置模型服务';
  }

  function isLocalAiEndpoint(endpoint) {
    try {
      var url = new URL(String(endpoint || '').trim());
      return LOCAL_HOST_RE.test(url.hostname) || /\.local$/i.test(url.hostname);
    } catch (e) {
      return false;
    }
  }

  function localFieldHintText(field) {
    if (!field) return '';
    return normalizeFieldKey([
      field.labelSummary,
      field.questionText,
      field.label,
      field.placeholder,
      field.name,
      field.id,
    ].filter(Boolean).join(' '));
  }

  // email1 / email2 / 邮箱3 / 邮箱（备用）这类“同一类信息的第 N 条”要当成同一族：
  // 去掉尾部序号和括注，剩下的才是语义主体，否则自定义字段根本匹配不上表单
  function profileKeyFamily(key) {
    var norm = normalizeFieldKey(key);
    if (!norm) return '';
    var stripped = norm
      .replace(/[（(【\[][^)）】\]]*[)）】\]]/g, '')
      .replace(/[0-9０-９①②③④⑤⑥⑦⑧⑨零一二三四五六七八九十]+$/g, '')
      .replace(/(备用|第二|第三|常用|默认|主用|primary|default|backup|alternate|second)$/g, '');
    return stripped || norm;
  }

  // 把同族字段再归到“标准字段”（邮箱3 → 邮箱 → email），这样三个自定义邮箱能凑成一组候选
  function profileKeyGroup(key) {
    var family = profileKeyFamily(key);
    if (!family) return '';
    var lower = String(key || '').toLowerCase().trim();
    if (PROFILE_KEY_ALIASES[lower]) return lower;
    for (var canon in PROFILE_KEY_ALIASES) {
      if (!Object.prototype.hasOwnProperty.call(PROFILE_KEY_ALIASES, canon)) continue;
      var aliases = PROFILE_KEY_ALIASES[canon];
      for (var i = 0; i < aliases.length; i++) {
        if (normalizeFieldKey(aliases[i]) === family) return canon;
      }
    }
    return family;
  }

  function scoreProfileFieldMatch(fieldNorm, profileKey) {
    if (!fieldNorm) return 0;
    var keyNorm = normalizeFieldKey(profileKey);
    if (!keyNorm) return 0;
    var candidates = [keyNorm];
    var family = profileKeyFamily(profileKey);
    if (family && family !== keyNorm) candidates.push(family);
    var aliases = PROFILE_KEY_ALIASES[String(profileKey || '').toLowerCase()];
    if (aliases) {
      aliases.forEach(function(alias) { candidates.push(normalizeFieldKey(alias)); });
    }
    var best = 0;
    candidates.forEach(function(candidate) {
      if (!candidate) return;
      if (fieldNorm === candidate) best = Math.max(best, 95);
      else if (candidate.length >= 2 && fieldNorm.indexOf(candidate) !== -1) best = Math.max(best, 80);
      else if (fieldNorm.length >= 2 && candidate.indexOf(fieldNorm) !== -1) best = Math.max(best, 65);
    });
    return best;
  }

  // 输入类型/命名给出的额外线索：email 输入框优先配 email 档案，避免被 "Email address" 里的 address 抢走
  function profileFieldTypeBonus(field, profileKey) {
    var key = String(profileKey || '').toLowerCase();
    var type = String((field && field.type) || '').toLowerCase();
    var nameAndId = normalizeFieldKey(((field && field.name) || '') + ' ' + ((field && field.id) || ''));
    var keyNorm = normalizeFieldKey(profileKey);
    var bonus = 0;
    if (type === 'email' && /email|邮箱|邮件|mail/.test(key)) bonus += 30;
    if (type === 'tel' && /phone|mobile|tel|电话|手机/.test(key)) bonus += 30;
    if (type === 'url' && /website|url|blog|homepage|网站|主页/.test(key)) bonus += 30;
    if (keyNorm && nameAndId.indexOf(keyNorm) !== -1) bonus += 10;
    return bonus;
  }

  function fieldChoiceOptionsText(field) {
    return [field && field.options, field && field.radioOptions, field && field.checkboxOptions]
      .filter(Boolean).join(' ');
  }

  function isChoiceLikeField(field) {
    if (!field) return false;
    if (String(field.tag || '').toLowerCase() === 'select') return true;
    var t = String(field.type || '').toLowerCase();
    return t === 'select' || t === 'select-one' || t === 'select-multiple' || t === 'radio' || t === 'checkbox';
  }

  // 用档案直接凑出填充结果：不联网、不调用模型，敏感字段另由 merge* 补充
  function buildLocalProfileResult(fields, profile, surveyMode) {
    var result = {};
    if (surveyMode) return result;
    var entries = Object.keys(profile || {}).filter(function(key) {
      if (isSensitiveProfileKey(key) || isPasswordProfileKey(key)) return false;
      var value = profile[key];
      return value !== undefined && value !== null && String(value).trim() !== '';
    }).map(function(key) {
      return { key: key, value: String(profile[key]).trim() };
    });
    if (!entries.length) return result;
    (fields || []).forEach(function(field, idx) {
      if (!field) return;
      if (isSensitiveFieldDescriptor(field) || isPasswordFieldDescriptor(field)) return;
      var hint = localFieldHintText(field);
      if (!hint) return;
      var bestScore = 0;
      var bestValue = '';
      entries.forEach(function(entry) {
        var baseScore = scoreProfileFieldMatch(hint, entry.key);
        if (baseScore < 65) return;
        var score = baseScore + profileFieldTypeBonus(field, entry.key);
        if (score > bestScore) {
          bestScore = score;
          bestValue = entry.value;
        }
      });
      if (bestScore < 65) return;
      if (isChoiceLikeField(field)) {
        var optionNorm = normalizeFieldKey(fieldChoiceOptionsText(field));
        if (!optionNorm) return;
        if (optionNorm.indexOf(normalizeFieldKey(bestValue)) === -1) return;
      }
      result[String(idx)] = bestValue;
    });
    return result;
  }

  // 一个字段可能有多条同类档案（email1 / email2 / 邮箱3 / 备用邮箱）：把它们收成一组候选，
  // 预览里给用户下拉挑一个；没有预览时用打分最高的那条。
  function buildLocalProfileCandidates(fields, profile) {
    var out = {};
    var entries = Object.keys(profile || {}).filter(function(key) {
      if (isSensitiveProfileKey(key) || isPasswordProfileKey(key)) return false;
      var value = profile[key];
      return value !== undefined && value !== null && String(value).trim() !== '';
    }).map(function(key) {
      return { key: key, value: String(profile[key]).trim(), group: profileKeyGroup(key) };
    });
    if (!entries.length) return out;
    (fields || []).forEach(function(field, idx) {
      if (!field) return;
      if (isSensitiveFieldDescriptor(field) || isPasswordFieldDescriptor(field)) return;
      var hint = localFieldHintText(field);
      if (!hint) return;
      // 先找最像的那条档案，只把它所在的“同一类”收成候选，
      // 避免把地址、公司名这种沾边的字段也塞进邮箱的下拉里
      var bestScore = 0;
      var bestGroup = '';
      entries.forEach(function(entry) {
        var baseScore = scoreProfileFieldMatch(hint, entry.key);
        if (baseScore < 65) return;
        var score = baseScore + profileFieldTypeBonus(field, entry.key);
        if (score >= bestScore && entry.group) {
          bestScore = score;
          bestGroup = entry.group;
        }
      });
      if (!bestGroup) return;
      var values = [];
      entries.forEach(function(entry) {
        if (entry.group !== bestGroup || !entry.value) return;
        if (values.indexOf(entry.value) !== -1) return;
        if (isChoiceLikeField(field)) {
          var optionNorm = normalizeFieldKey(fieldChoiceOptionsText(field));
          if (!optionNorm || optionNorm.indexOf(normalizeFieldKey(entry.value)) === -1) return;
        }
        values.push(entry.value);
      });
      if (values.length > 1) out[String(idx)] = values.slice(0, 6);
    });
    return out;
  }

  function mergeCandidateMaps(base, extra) {
    var out = {};
    var maps = [base || {}, extra || {}];
    maps.forEach(function(map) {
      Object.keys(map).forEach(function(k) {
        var list = out[k] || [];
        (map[k] || []).forEach(function(v) {
          if (v && list.indexOf(v) === -1) list.push(v);
        });
        out[k] = list;
      });
    });
    return out;
  }

  function candidatesForResult(candidates, result) {
    var merged = {};
    Object.keys(result || {}).forEach(function(k) {
      var list = (candidates && candidates[k] ? candidates[k].slice() : []);
      var current = String(result[k] == null ? '' : result[k]);
      var at = list.indexOf(current);
      if (at === 0) { merged[k] = list; return; }
      if (at > 0) list.splice(at, 1);
      if (current) list.unshift(current);
      if (list.length > 1) merged[k] = list;
    });
    return merged;
  }

  function friendlyModelError(message) {
    var msg = String(message || '');
    if (/model_missing/.test(msg)) return '还没有选择模型';
    if (/model_timeout|超时|timed? ?out/i.test(msg)) return '模型响应超时';
    if (/无法连接本地模型服务/.test(msg)) return '连不上本地模型服务（核对端口/地址，或点设置里的「测试连接」看详情）';
    if (/无法连接|Failed to fetch|NetworkError|ERR_CONNECTION|ECONNREFUSED/i.test(msg)) return '连不上模型服务';
    if (/Origin 未放行|OLLAMA_ORIGINS/.test(msg)) return '本地模型拒绝了扩展请求（Origin 未放行）';
    if (/HTTP 401|unauthorized|invalid.{0,12}(api|key)/i.test(msg)) return 'API Key 无效';
    if (/HTTP 403|forbidden/i.test(msg)) return 'API Key 没有权限';
    if (/HTTP 404|model.{0,12}not.{0,6}found/i.test(msg)) return '模型或接口地址不存在';
    if (/HTTP 429|rate.?limit/i.test(msg)) return '请求过于频繁';
    if (/HTTP 5\d\d|service unavailable|bad gateway/i.test(msg)) return '模型服务暂时不可用';
    if (/no valid JSON|JSON parse|返回异常|empty/i.test(msg)) return '模型返回内容无法解析';
    if (/quota_exhausted|rate_limited/i.test(msg)) return 'AI 推荐次数已用完';
    if (/pro_required|revoked|expired|device_/i.test(msg)) return 'Pro 权益不可用';
    return '模型调用失败';
  }

  // 统一的降级出口：模型不可用 / 未配置 / 返回空时，用本地档案把能填的先填了
  async function finishWithLocalProfile(fields, form, btn, profile, surveyMode, reason, controlsOverride) {
    hideFillLoading();
    if (surveyMode) return false;
    const result = buildLocalProfileResult(fields, profile, surveyMode);
    filterPasswordResults(fields, result, profile);
    mergePasswordProfileResults(fields, result, profile);
    filterSensitiveResults(fields, result, profile);
    mergeSensitiveProfileResults(fields, result, profile);
    const count = Object.keys(result).length;
    if (!count) return false;
    const notice = (reason ? reason + '，' : '') + '已改用本地档案匹配（不联网），共 ' + count + ' 项，请核对后再确认填充';
    if (previewMode) {
      await showPreview(fields, result, form, btn, profile, surveyMode, {
        notice: notice,
        candidates: candidatesForResult(buildLocalProfileCandidates(fields, profile), result),
      });
      return true;
    }
    applyFill(fields, result, form, controlsOverride);
    autoLearnFromAI(result, profile, fields);
    incrementDailyCount();
    attachLearningListener(form);
    showToast('模型不可用，已用本地档案填充 ' + count + ' 个字段', false, undoLastFill);
    return true;
  }

  function isVisibleControl(el) {
    if (!el || el.disabled || el.readOnly || isSensitiveField(el)) return false;
    const rect = el.getBoundingClientRect();
    var style = window.getComputedStyle ? window.getComputedStyle(el) : null;
    if (style && (style.display === 'none' || style.visibility === 'hidden')) return false;
    return el.isContentEditable || el.type === 'radio' || el.type === 'checkbox' || (rect.width >= 20 && rect.height >= 10);
  }

  function getVisibleControls(container) {
    return Array.from(container.querySelectorAll(FIELD_SELECTOR)).filter(isVisibleControl);
  }

  function extractFields(form, controlsOverride) {
    const fields = [];
    const inputs = (controlsOverride && controlsOverride.length) ? controlsOverride : getVisibleControls(form);
    inputs.forEach((el, idx) => {
      const isEditable = el.isContentEditable;
      const label = findLabel(el, form);
      const labelSummary = summarizeLongTitle(label);
      const choiceGroup = (el.type === 'radio' || el.type === 'checkbox') ? getChoiceGroupControls(el, form) : [];
      const choiceGroupKey = choiceGroup.length > 1 ? getChoiceGroupKey(choiceGroup, el.type) : '';
      if (isSensitiveField(el, label)) return;
      fields.push({
        index: idx,
        choiceGroupKey: choiceGroupKey,
        tag: el.tagName.toLowerCase(),
        type: isEditable ? 'contenteditable' : (el.type || ''),
        name: el.name || el.id || el.getAttribute('data-name') || '',
        id: el.id || '',
        placeholder: el.placeholder || '',
        label: label,
        labelSummary: labelSummary && labelSummary !== label ? labelSummary : '',
        radioOptions: el.type === 'radio' ? getRadioOptions(el, form) : '',
        checkboxOptions: el.type === 'checkbox' ? getCheckboxOptions(el, form) : '',
        required: el.required || false,
        options: el.tagName === 'SELECT'
          ? Array.from(el.options).map(o => o.text).join(', ')
          : '',
        selectOptions: el.tagName === 'SELECT'
          ? Array.from(el.options).map(o => normalizeLabelText(o.text) + ':' + o.value).join(', ')
          : '',
      });
    });
    // Deduplicate radio/checkbox groups
  var seen = {};
  var deduped = [];
  fields.forEach(function(f) {
    if (f.type === 'radio' || f.type === 'checkbox') {
      var key = f.choiceGroupKey || (f.type + '_' + (f.name || normalizeFieldKey(f.label)));
      if (seen[key]) return;
      seen[key] = true;
    }
    deduped.push(f);
  });
  return deduped;
  }

  function getRadioOptions(el, form) {
    var radios = getChoiceGroupControls(el, form).filter(function(c) { return c.type === 'radio'; });
    var options = [];
    radios.forEach(function(r) {
      var label = controlLabel(r) || r.value;
      options.push(label + ':' + r.value);
    });
    return options.join(', ');
  }

  function getCheckboxOptions(el, form) {
    var checks = getChoiceGroupControls(el, form).filter(function(c) { return c.type === 'checkbox'; });
    var options = [];
    checks.forEach(function(c) {
      var label = controlLabel(c) || c.value;
      options.push(label + ':' + c.value);
    });
    return options.join(', ');
  }
function triggerGlow(form, controlsOverride) {
    var inputs = (controlsOverride && controlsOverride.length) ? controlsOverride : getVisibleControls(form);
    inputs.forEach(function(el, i) {
      setTimeout(function() {
        el.classList.add('aff-glow');
        el.addEventListener('animationend', function() { el.classList.remove('aff-glow'); }, { once: true });
      }, i * 40);
    });
  }

  function normalizeLabelText(text) {
    return String(text || '')
      .replace(/[ⓘ]/g, '')
      .replace(/\s+/g, ' ')
      .replace(/^[\s*＊]+/, '')
      .replace(/[\s*＊]+$/, '')
      .trim();
  }

  function compactLeadSentence(text) {
    return normalizeLabelText(text)
      .replace(/^[你您]的?/, '')
      .replace(/是什么[？?]?$/, '')
      .replace(/有哪些[？?]?$/, '')
      .replace(/请(详细)?(描述|说明|列出|填写|选择)/g, '')
      .trim();
  }

  function summarizeLongTitle(text) {
    var clean = normalizeLabelText(text);
    if (!clean || clean.length <= LONG_TITLE_LIMIT) return clean;
    var withoutExamples = clean
      .replace(/（[^）]{0,80}(例如|比如|如|示例)[^）]*）/g, '')
      .replace(/\([^)]{0,80}(e\.g\.|example|for example)[^)]*\)/ig, '')
      .replace(/例如[:：].*$/i, '')
      .replace(/比如[:：].*$/i, '');
    withoutExamples = normalizeLabelText(withoutExamples);
    if (withoutExamples && withoutExamples.length <= LONG_TITLE_LIMIT) return withoutExamples;

    var sentences = (withoutExamples || clean).match(/[^。！？?；;]+[。！？?；;]?/g) || [];
    if (sentences.length > 1) {
      var summary = compactLeadSentence(sentences[0]);
      var rest = sentences.slice(1).join(' ');
      var hints = [];
      if (/项目|案例|经历|作品/.test(rest)) hints.push('项目经历');
      if (/多久|多长时间|持续|时间/.test(rest)) hints.push('持续时间');
      if (/原因|为什么|理由/.test(rest)) hints.push('原因');
      if (/要求|期望|接受/.test(rest)) hints.push('要求');
      if (/补充|其他|了解/.test(rest)) hints.push('补充信息');
      if (hints.length) summary += '、' + hints.join('、');
      summary = normalizeLabelText(summary);
      if (summary && summary.length <= LONG_TITLE_LIMIT) return summary;
      if (summary && summary.length <= LONG_TITLE_LIMIT + 8) return summary.slice(0, LONG_TITLE_LIMIT - 3) + '...';
    }

    var firstClause = (withoutExamples || clean).split(/[，,、]/)[0];
    firstClause = compactLeadSentence(firstClause);
    if (firstClause && firstClause.length >= 6 && firstClause.length <= LONG_TITLE_LIMIT) return firstClause;
    return clean.slice(0, LONG_TITLE_LIMIT - 3).trim() + '...';
  }

  function looksLikeFieldWrapper(node) {
    if (!node || !node.querySelectorAll) return false;
    var cls = ((node.className || '') + ' ' + (node.id || '')).toString().toLowerCase();
    if (/(inputs|inputouter|inputmain|wrapper|inner|suffix|prefix|choice|option|radio|checkbox)/.test(cls)) return false;
    return /(formfield|form-field|field[-_\s]|j-field|fieldmodule|form-item|form_item|fielditem)/.test(cls);
  }

  function findFieldWrapper(el, form) {
    var parent = el ? el.parentElement : null;
    while (parent && parent !== form && parent !== document.body && parent !== document.documentElement) {
      if (looksLikeFieldWrapper(parent) && parent.querySelectorAll(FIELD_SELECTOR).length >= 1) return parent;
      parent = parent.parentElement;
    }
    return null;
  }

  function nodeTextWithoutControls(node) {
    if (!node) return '';
    if (typeof node.cloneNode !== 'function') return normalizeLabelText(node.textContent || node.innerText || '');
    var clone = node.cloneNode(true);
    clone.querySelectorAll('input, textarea, select, button, svg, [contenteditable="true"], [contenteditable="plaintext-only"]').forEach(function(child) {
      child.remove();
    });
    return normalizeLabelText(clone.textContent || '');
  }

  function findFieldWrapperLabel(el, form) {
    var wrapper = findFieldWrapper(el, form);
    if (!wrapper) return '';
    var controlsChild = null;
    var children = Array.from(wrapper.children || []);
    for (var i = 0; i < children.length; i++) {
      if (children[i] === el || children[i].contains(el)) {
        controlsChild = children[i];
        break;
      }
    }
    var candidates = children.filter(function(child) {
      if (controlsChild && child === controlsChild) return false;
      if (child === el || child.contains(el)) return false;
      if (child.querySelectorAll && child.querySelectorAll(FIELD_SELECTOR).length) return false;
      var cls = ((child.className || '') + ' ' + (child.id || '')).toString().toLowerCase();
      if (/(error|help|note|tip|hint|description|suffix|prefix|button|action|icon)/.test(cls)) return false;
      return /(label|title|question|subject|caption|name)/.test(cls) || child.matches('label, legend, h1, h2, h3, h4, h5, h6');
    });
    for (var j = 0; j < candidates.length; j++) {
      var text = nodeTextWithoutControls(candidates[j]);
      if (text && text.length <= 300) return text;
    }
    for (var k = 0; k < children.length; k++) {
      var child = children[k];
      if (controlsChild && child === controlsChild) break;
      if (child === el || child.contains(el)) break;
      if (child.querySelectorAll && child.querySelectorAll(FIELD_SELECTOR).length) continue;
      var fallback = nodeTextWithoutControls(child);
      if (fallback && fallback.length <= 300) return fallback;
    }
    return '';
  }

  function precedingFieldText(parent, el) {
    if (!parent || parent === el) return '';
    var children = parent.children;
    for (var i = 0; i < children.length; i++) {
      var child = children[i];
      if (child === el || child.contains(el)) break;
      if (child.querySelector('input, textarea, select')) continue;
      if (!/^(LABEL|SPAN|DIV|P|H[1-6]|DT|DD|TD|TH|STRONG|EM)$/i.test(child.tagName)) continue;
      var cls = (child.className || '').toString().toLowerCase();
      if (/(prefix|icon|append|suffix|btn|button|error|tip|placeholder)/.test(cls)) continue;
      var text = normalizeLabelText(child.textContent || '');
      if (text && text.length <= 300) return text;
      if (text && text.length > 40 && text.length <= 180) return text;
      if (text && text.length > 180 && text.length <= 300) return text;
      if (!text || text.length > 40 || /[，。；：！？、]/.test(text)) continue;
      return text;
    }
    return '';
  }

  function findLabel(el, form) {
    // For radio/checkbox groups, find the group label
    if (el.type === 'radio' || el.type === 'checkbox') {
      // Look for a parent .field or similar container with a label
      var container = el.closest('.field, .form-group, fieldset');
      if (container) {
        var groupLabel = container.querySelector(':scope > label:not([for]), :scope > .label, legend');
        if (groupLabel) return groupLabel.textContent.trim();
      }
    }
    var wrapperLabel = findFieldWrapperLabel(el, form);
    if (wrapperLabel) return wrapperLabel;
    if (el.id) {
      var label = form.querySelector('label[for="' + CSS.escape(el.id) + '"]')
      if (label) return label.textContent.trim();
    }
    var parent = el.parentElement;
    while (parent && parent !== form) {
      if (parent.tagName === 'LABEL') return parent.textContent.replace(el.value || '', '').trim();
      parent = parent.parentElement;
    }
    var prev = el.previousElementSibling;
    if (prev && prev.tagName === 'LABEL') return prev.textContent.trim();
    var labelledby = el.getAttribute('aria-labelledby');
    if (labelledby) {
      var refs = labelledby.split(/\s+/).map(function(id) {
        return document.querySelector('#' + CSS.escape(id));
      }).filter(Boolean);
      if (refs.length) {
        var joined = refs.map(function(n) { return (n.textContent || '').trim(); }).filter(Boolean).join(' ');
        if (joined) return joined;
      }
    }
    var aria = el.getAttribute('aria-label');
    if (aria) return aria.trim();
    var parent = el.parentElement;
    while (parent && parent !== form) {
      var wrapperLabel = precedingFieldText(parent, el);
      if (wrapperLabel) return wrapperLabel;
      parent = parent.parentElement;
    }
    return '';
  }

  function cleanQuestionText(s) {
    return String(s || '')
      .replace(/\s+/g, ' ')
      .replace(/^\d+\s*\*?\s*必填\s*/i, '')
      .replace(/^\s*\d+\s*[.、．:：]\s*/, '')
      .replace(/^[\s。，、：！？]+/, '')
      .trim().slice(0, 300);
  }

  function findQuestionTitle(container, control) {
    var titleEl = container.querySelector('.question-title, .survey-question__title, .question__title, legend, [role="heading"], [class*="question-title"]');
    if (titleEl) {
      var titleText = titleEl.textContent || '';
      var seqEl = titleEl.querySelector('.question-seq, .seq, .survey-question__seq');
      var reqEl = titleEl.querySelector('.question-required, .required, .survey-question__required');
      if (seqEl) titleText = titleText.replace(seqEl.textContent || '', '');
      if (reqEl) titleText = titleText.replace(reqEl.textContent || '', '');
      var cleaned = cleanQuestionText(titleText);
      if (cleaned) return cleaned;
    }
    var children = Array.from(container.children || []);
    var parts = [];
    for (var i = 0; i < children.length; i++) {
      var child = children[i];
      if (child === control || child.contains(control)) break;
      if (child.querySelectorAll(FIELD_SELECTOR).length) break;
      var cls = ((child.className || '') + ' ' + (child.id || '')).toLowerCase();
      if (/(option|choice|answer-item|radio|checkbox|select|input)/.test(cls)) continue;
      var text = cleanQuestionText(child.textContent);
      if (text) parts.push(text);
      if (parts.length >= 2) break;
    }
    if (parts.length) return parts.join(' ').trim();
    var legend = container.querySelector(':scope > legend');
    if (legend) return cleanQuestionText(legend.textContent);
    return '';
  }

  function findQuestionInfo(control, form) {
    var el = control.parentElement;
    var depth = 0;
    while (el && el !== form && el !== document.body && el !== document.documentElement && depth < 10) {
      var tag = (el.tagName || '').toLowerCase();
      var cls = ((el.className || '') + ' ' + (el.id || '')).toLowerCase();
      if (tag === 'fieldset') {
        var text = findQuestionTitle(el, control);
        return { container: el, text: text };
      }
      if (/(question|survey|quiz|exam|que|test)/.test(cls) && el.querySelectorAll(FIELD_SELECTOR).length >= 1) {
        return { container: el, text: findQuestionTitle(el, control) };
      }
      el = el.parentElement;
      depth++;
    }
    return null;
  }

  function controlLabel(el) {
    if (!el) return '';
    if (el.labels && el.labels[0]) return normalizeLabelText(el.labels[0].textContent);
    if (el.id) {
      var explicit = document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
      if (explicit) return normalizeLabelText(explicit.textContent);
    }
    var closestLabel = el.closest && el.closest('label');
    if (closestLabel) {
      var labelText = nodeTextWithoutControls(closestLabel);
      if (labelText) return labelText;
    }
    var next = el.nextElementSibling;
    if (next) {
      var nextText = nodeTextWithoutControls(next);
      if (nextText && nextText.length <= 120) return nextText;
    }
    var prev = el.previousElementSibling;
    if (prev) {
      var prevText = nodeTextWithoutControls(prev);
      if (prevText && prevText.length <= 120) return prevText;
    }
    var parent = el.parentElement;
    var depth = 0;
    while (parent && parent !== document.body && parent !== document.documentElement && depth < 4) {
      var choiceControls = parent.querySelectorAll('input[type="radio"], input[type="checkbox"]');
      var cls = ((parent.className || '') + ' ' + (parent.id || '')).toString().toLowerCase();
      var looksLikeChoice = choiceControls.length === 1 && (
        parent.tagName === 'LI' ||
        parent.tagName === 'LABEL' ||
        /(option|choice|answer|radio|checkbox|cell|item)/.test(cls)
      );
      if (looksLikeChoice) {
        var text = nodeTextWithoutControls(parent);
        if (text && text.length <= 120) return text;
      }
      parent = parent.parentElement;
      depth++;
    }
    return '';
  }

  function getChoiceGroupControls(el, form) {
    if (!el || (el.type !== 'radio' && el.type !== 'checkbox')) return el ? [el] : [];
    var scope = form || document;
    var sameName = el.name
      ? Array.prototype.filter.call(scope.querySelectorAll('input[type="' + el.type + '"]'), function(c) { return c.name === el.name; })
      : [];
    var wrapper = findFieldWrapper(el, scope);
    if (wrapper) {
      var wrapperChoices = getVisibleControls(wrapper).filter(function(c) { return c.type === el.type; });
      if (wrapperChoices.length > sameName.length) return wrapperChoices;
    }
    if (sameName.length) return sameName;
    return [el];
  }

  function getChoiceGroupKey(controls, type) {
    return String(type || '') + ':' + controls.map(function(c) {
      return c.name || c.id || controlLabel(c) || c.value || '';
    }).join('|');
  }

  function splitChoiceValues(value) {
    if (Array.isArray(value)) return value.map(function(v) { return normalizeLabelText(v); }).filter(Boolean);
    return String(value || '')
      .split(/[,，、;；\n\r]+/)
      .map(function(v) { return normalizeLabelText(v); })
      .filter(Boolean);
  }

  function choiceTokenMatches(optionValue, optionLabel, token) {
    var value = normalizeLabelText(optionValue);
    var label = normalizeLabelText(optionLabel);
    var t = normalizeLabelText(token);
    if (!t) return false;
    if (value === t || label === t) return true;
    var lower = t.toLowerCase();
    if (value.toLowerCase() === lower || label.toLowerCase() === lower) return true;
    var norm = normalizeFieldKey(t);
    var valueNorm = normalizeFieldKey(value);
    var labelNorm = normalizeFieldKey(label);
    if ((!!value && valueNorm === norm) || (!!label && labelNorm === norm)) return true;
    var labelBase = normalizeFieldKey(label.replace(/（[^）]*）/g, '').replace(/\([^)]*\)/g, ''));
    var tokenBase = normalizeFieldKey(t.replace(/（[^）]*）/g, '').replace(/\([^)]*\)/g, ''));
    return !!labelBase && !!tokenBase && labelBase === tokenBase;
  }

  function choiceMatchesAny(optionValue, optionLabel, tokens) {
    return tokens.some(function(token) { return choiceTokenMatches(optionValue, optionLabel, token); });
  }

  function collectQuestionOptions(controls, type) {
    if (type === 'select') {
      var select = controls.find(function(c) { return c.tagName === 'SELECT'; });
      if (!select) return '';
      return Array.from(select.options).map(function(o) { return o.text; }).join(', ');
    }
    var typeName = type === 'radio' ? 'radio' : 'checkbox';
    return controls.filter(function(c) { return c.type === typeName; })
      .map(function(c) { return (controlLabel(c) || c.value) + ':' + c.value; })
      .join(', ');
  }

  function findQuestionGroups(container) {
    var raw = Array.from(container.querySelectorAll(SURVEY_NODE_SELECTOR));
    if (container.matches && container.matches(SURVEY_NODE_SELECTOR)) raw.unshift(container);
    var candidates = raw.filter(function(node) {
      return node.querySelectorAll(FIELD_SELECTOR).length >= 1;
    });
    function hasTitle(node) {
      return !!node.querySelector(SURVEY_TITLE_SELECTOR);
    }
    var hasAnyTitle = candidates.some(hasTitle);
    return candidates.filter(function(node) {
      if (hasAnyTitle) {
        // Drop option containers nested inside a titled question.
        if (!hasTitle(node)) {
          var insideTitled = candidates.some(function(other) {
            return other !== node && other.contains(node) && hasTitle(other);
          });
          if (insideTitled) return false;
        }
        // Drop wrappers that merely contain titled questions.
        var containsTitled = candidates.some(function(other) {
          return other !== node && node.contains(other) && hasTitle(other);
        });
        return !containsTitled;
      }
      // No title marker found: keep the innermost candidate.
      return !candidates.some(function(other) { return other !== node && node.contains(other); });
    });
  }

  function findSurveyContainer(input) {
    var el = input.parentElement;
    while (el && el !== document.documentElement) {
      var groups = findQuestionGroups(el);
      var selfIsGroup = groups.indexOf(el) !== -1;
      if (!selfIsGroup && groups.length >= 2) return el;
      var cls = ((el.className || '') + ' ' + (el.id || '')).toLowerCase();
      if (!selfIsGroup && groups.length >= 1 && /(survey|questionnaire|quiz|exam|question)/.test(cls)) return el;
      el = el.parentElement;
    }
    return null;
  }

  function looksLikeSurvey(form) {
    if (!form) return false;
    var cls = ((form.className || '') + ' ' + (form.id || '')).toLowerCase();
    if (/survey|questionnaire|问卷|调查|quiz|exam|答题|考试|试卷|question/.test(cls)) return true;
    var text = (form.textContent || '').slice(0, 20000).toLowerCase();
    var marker = /问卷|调查|满意度|答题|考试|试卷|questionnaire|survey|quiz|exam/i;
    var qNodes = form.querySelectorAll(SURVEY_NODE_SELECTOR);
    var meaningful = 0;
    for (var i = 0; i < qNodes.length; i++) {
      if (qNodes[i].querySelectorAll(FIELD_SELECTOR).length >= 1) meaningful++;
    }
    var radioNames = new Set();
    form.querySelectorAll('input[type="radio"]').forEach(function(r) { if (r.name) radioNames.add(r.name); });
    return (marker.test(text) && meaningful >= 1) || (meaningful >= 2 && (radioNames.size >= 2 || marker.test(text)));
  }

  function extractSurveyFields(form) {
    var allControls = getVisibleControls(form);
    var groups = findQuestionGroups(form);
    return groups.map(function(group, gi) {
      var controls = allControls.filter(function(c) { return group.contains(c); });
      if (!controls.length) return null;
      var first = controls[0];
      var type = controls.some(function(c) { return c.type === 'radio'; }) ? 'radio'
        : controls.some(function(c) { return c.type === 'checkbox'; }) ? 'checkbox'
        : controls.some(function(c) { return c.tagName === 'SELECT'; }) ? 'select'
        : controls.some(function(c) { return c.tagName === 'TEXTAREA'; }) ? 'textarea'
        : controls.some(function(c) { return c.isContentEditable; }) ? 'contenteditable'
        : 'text';
      var question = findQuestionTitle(group, first) || findLabel(first, form) || first.placeholder || first.name || '';
      var optionText = collectQuestionOptions(controls, type);
      var controlIndexes = controls.map(function(c) { return allControls.indexOf(c); }).filter(function(i) { return i >= 0; });
      var questionSummary = summarizeLongTitle(question);
      return {
        surveyMode: true,
        questionId: gi,
        question: question,
        questionText: question,
        questionSummary: questionSummary && questionSummary !== question ? questionSummary : '',
        index: controlIndexes[0] || 0,
        controlIndexes: controlIndexes,
        tag: first.tagName.toLowerCase(),
        type: type,
        name: first.name || first.id || '',
        id: first.id || '',
        placeholder: first.placeholder || '',
        label: question,
        labelSummary: questionSummary && questionSummary !== question ? questionSummary : '',
        radioOptions: type === 'radio' ? optionText : '',
        checkboxOptions: type === 'checkbox' ? optionText : '',
        options: type === 'select' ? optionText : '',
        required: controls.some(function(c) { return c.required; }),
      };
    }).filter(Boolean);
  }

  function resetButton(btn, surveyMode) {
    if (!btn) return;
    btn.classList.remove('aff-loading');
    btn.innerHTML = surveyMode
      ? '<span class="aff-icon">\u270d</span> \u95ee\u5377\u7b54\u9898'
      : '<span class="aff-icon">\u2728</span> AI \u586b\u5145';
  }

  function setFillLoadingText(overlay, title, detail) {
    if (!overlay) return;
    var titleEl = overlay.querySelector('.aff-fill-loading-title');
    var detailEl = overlay.querySelector('.aff-fill-loading-detail');
    if (titleEl) titleEl.textContent = title || '';
    if (detailEl) detailEl.textContent = detail || '';
  }

  function showFillLoading(surveyMode, count) {
    hideFillLoading();
    var overlay = document.createElement('div');
    overlay.className = 'aff-fill-loading-overlay';
    overlay.setAttribute('role', 'status');
    overlay.setAttribute('aria-live', 'polite');
    overlay.innerHTML =
      '<div class="aff-fill-loading-panel">' +
        '<span class="aff-fill-loading-spinner"></span>' +
        '<div class="aff-fill-loading-copy">' +
          '<div class="aff-fill-loading-title"></div>' +
          '<div class="aff-fill-loading-detail"></div>' +
        '</div>' +
      '</div>';
    document.body.appendChild(overlay);
    fillLoadingOverlay = overlay;
    setFillLoadingText(
      overlay,
      surveyMode ? '\u6b63\u5728\u8bc6\u522b\u9898\u76ee...' : '\u6b63\u5728\u8bc6\u522b\u5b57\u6bb5...',
      surveyMode ? ('\u5df2\u627e\u5230 ' + count + ' \u4e2a\u9898\u76ee') : ('\u5df2\u627e\u5230 ' + count + ' \u4e2a\u5b57\u6bb5')
    );
    return overlay;
  }

  function hideFillLoading(overlay) {
    var target = overlay || fillLoadingOverlay;
    if (!target) return;
    if (target === fillLoadingOverlay) fillLoadingOverlay = null;
    target.remove();
  }

  function createButton(form) {
    const btn = document.createElement('div');
    btn.className = 'aff-btn';
    btn.innerHTML = '<span class="aff-icon">\u2728</span> AI \u586b\u5145';
    btn.title = 'AI \u667a\u80fd\u586b\u5145\u6b64\u8868\u5355';
    btn.addEventListener('click', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      await handleFill(form, btn);
    });

    btn.addEventListener('mouseenter', () => {
      clearTimeout(hideTimer);
    });

    btn.addEventListener('mouseleave', (e) => {
      if (activeForm && activeForm.contains(e.relatedTarget)) return;
      scheduleHide();
    });
    document.body.appendChild(btn);
    positionButton(btn, form);
    return btn;
  }

  function positionButton(btn, form) {
    const rect = form.getBoundingClientRect();
    btn.style.top = (rect.top + window.scrollY - 2) + 'px';
    btn.style.left = (rect.right + window.scrollX + 8) + 'px';
  }

  function showButtonForForm(form) {
    if (!isEnabled) return;
    clearTimeout(hideTimer);
    if (currentBtn) { currentBtn.remove(); currentBtn = null; }
    ensureListeners(form);
    const surveyMode = looksLikeSurvey(form);
    const fields = surveyMode ? extractSurveyFields(form) : extractFields(form);
    if (fields.length === 0) return;
    if (!surveyMode) attachLearningListener(form);
    currentBtn = createButton(form);
    if (surveyMode) {
      currentBtn.setAttribute('data-survey', '1');
      currentBtn.innerHTML = '<span class="aff-icon">\u270d</span> \u95ee\u5377\u7b54\u9898';
      currentBtn.title = 'AI \u667a\u80fd\u4f5c\u7b54\u6b64\u95ee\u5377/\u8bd5\u5377';
    }
    activeForm = form;
    triggerGlow(form);
    currentBtn.classList.add('aff-visible');
    reportHoverFrame(true);
    // 本地模型冷启动要好几秒：鼠标刚停到表单上就把模型预热起来，等按快捷键时已经在内存里
    if (!lastWarmAskAt || Date.now() - lastWarmAskAt > 60000) {
      lastWarmAskAt = Date.now();
      try {
        chrome.runtime.sendMessage({ type: 'warmLocalModel' }, function() { void chrome.runtime.lastError; });
      } catch (e) {}
    }
  }

  // 表单在 iframe 里时，"鼠标停在哪张表上"只有那个框架知道；报给后台，
  // 快捷键才会把填充路由到这个框架，而不是永远发给顶层页面。
  var lastHoverReportAt = 0;
  var lastHoverReportedForm = null;
  function reportHoverFrame(hasTarget) {
    var form = hasTarget ? activeForm : null;
    var now = Date.now();
    if (lastHoverReportedForm === form && now - lastHoverReportAt < 2000) return;
    lastHoverReportedForm = form;
    lastHoverReportAt = now;
    try {
      chrome.runtime.sendMessage({ type: 'hoverFrameTarget', hasTarget: !!form }, function() { void chrome.runtime.lastError; });
    } catch (e) {}
  }

  function hideButton() {
    clearTimeout(hideTimer);
    if (currentBtn) {
      currentBtn.classList.remove('aff-visible');
      var btn = currentBtn;
      currentBtn = null;
      setTimeout(() => {
        btn.remove();
      }, 200);
    }
    activeForm = null;
    reportHoverFrame(false);
  }

  function scheduleHide() {
    clearTimeout(hideTimer);
    hideTimer = setTimeout(hideButton, 120);
  }

  function ensureListeners(container) {
    if (attachedContainers.has(container)) return;
    attachedContainers.add(container);
    container.addEventListener('mouseleave', function(e) {
      if (currentBtn && currentBtn.contains(e.relatedTarget)) return;
      scheduleHide();
    });
  }

  // Per-form mouseenter/mouseleave — clean and predictable
  function attachToForm(form) {
    if (attachedContainers.has(form)) return;
    attachedContainers.add(form);
    form.addEventListener('mouseenter', () => {
      if (!isEnabled) return;
      if (activeForm === form) return;
      hideButton();
      showButtonForForm(form);
    });
    form.addEventListener('mouseleave', (e) => {
      if (currentBtn && currentBtn.contains(e.relatedTarget)) return;
      scheduleHide();
    });
  }

  document.querySelectorAll('form, [role="form"]').forEach(attachToForm);

  var attachScheduled = false;
  function scheduleFormAttach() {
    if (attachScheduled) return;
    attachScheduled = true;
    requestAnimationFrame(function() {
      attachScheduled = false;
      document.querySelectorAll('form, [role="form"]').forEach(attachToForm);
    });
  }
  new MutationObserver(scheduleFormAttach).observe(document.documentElement, { childList: true, subtree: true });

  function findFormContainer(input) {
    var el = input.parentElement;
    var pageInputCount = document.querySelectorAll(FIELD_SELECTOR).length;
    while (el && el !== document.body && el !== document.documentElement) {
      var count = el.querySelectorAll(FIELD_SELECTOR).length;
      if (count >= 2) return el;
      if (count === 1 && pageInputCount === 1) return el;
      var cls = (el.className || '').toString().toLowerCase();
      if (/login|sign|form|register|auth|account|modal/.test(cls) && count >= 1) return el;
      el = el.parentElement;
    }
    return document.body;
  }

  // div 布局的表单（很多 SPA 站点没有 <form>）：用输入框自己找容器，别直接当成“没有表单”
  function findFallbackFormContainer() {
    var candidates = [];
    try {
      document.querySelectorAll(FIELD_SELECTOR).forEach(function(el) {
        if (candidates.length >= 12) return;
        if (el.disabled || el.readOnly) return;
        if (isElementActuallyVisible(el)) candidates.push(el);
      });
    } catch (e) {}
    if (candidates.length < 2) return null;
    var anchor = document.activeElement && isFillableElement(document.activeElement)
      ? document.activeElement
      : candidates[0];
    var container = findFormContainer(anchor);
    if (!container) return null;
    return container.querySelectorAll(FIELD_SELECTOR).length >= 2 ? container : null;
  }

  // ===== 目标表单判定：光标优先 > 近期焦点 > 唯一可见表单 > 有歧义时让用户选 =====
  const FOCUS_ANCHOR_TTL_MS = 15000;
  const CLUSTER_GAP_PX = 160;
  const CLUSTER_CROSS_COLUMN_PX = 800;
  const SEARCH_BOX_HINT = /(^|[-_ ])q$|\bsearch\b|搜索|关键词|keyword|query/i;

  function looksLikeSearchBox(el) {
    if (!el) return false;
    if (String(el.type || '').toLowerCase() === 'search') return true;
    if (el.closest && el.closest('[role="search"]')) return true;
    if (el.closest && el.closest('form, [role="form"]')) return false;
    var hint = [
      el.name || '',
      el.id || '',
      el.placeholder || '',
      (el.getAttribute && el.getAttribute('aria-label')) || '',
    ].join(' ');
    return SEARCH_BOX_HINT.test(hint);
  }

  function commonAncestorOf(els) {
    if (!els || !els.length) return null;
    var node = els[0].parentElement;
    while (node && node !== document.documentElement) {
      var holdsAll = true;
      for (var i = 1; i < els.length; i++) {
        if (!node.contains(els[i])) { holdsAll = false; break; }
      }
      if (holdsAll) return node;
      node = node.parentElement;
    }
    return document.body;
  }

  function clusterDistance(cluster) {
    var r = cluster.container.getBoundingClientRect();
    var cx = r.left + r.width / 2;
    var cy = r.top + r.height / 2;
    var fresh = lastPointer.at && (Date.now() - lastPointer.at) < 5000;
    var px = fresh ? lastPointer.x : window.innerWidth / 2;
    var py = fresh ? lastPointer.y : window.innerHeight / 2;
    return (cx - px) * (cx - px) + (cy - py) * (cy - py);
  }

  function sortClustersByPointer(clusters) {
    return clusters.slice().sort(function(a, b) { return clusterDistance(a) - clusterDistance(b); });
  }

  function dedupeNestedClusters(clusters) {
    var out = [];
    clusters.forEach(function(c) {
      for (var i = 0; i < out.length; i++) {
        if (out[i].container === c.container) {
          if (c.controls.length > out[i].controls.length) out[i] = c;
          return;
        }
      }
      if (out.some(function(o) { return c.container.contains(o.container); })) return;
      out = out.filter(function(o) { return !c.container.contains(o.container); });
      out.push(c);
    });
    return out;
  }

  // 页面里"独立成块"的可见表单：优先 <form>/[role=form]/fieldset，没有就按 div 聚簇
  function collectVisibleFieldClusters() {
    var real = [];
    var div = [];
    try {
      document.querySelectorAll('form, [role="form"], fieldset').forEach(function(c) {
        if (c.tagName === 'FIELDSET' && c.closest('form')) return;
        var controls = getVisibleControls(c);
        if (controls.length < 2) return;
        var r = c.getBoundingClientRect();
        if (r.width === 0 && r.height === 0) return;
        if (r.bottom < 0 || r.top > window.innerHeight) return;
        real.push({ container: c, controls: controls });
      });
    } catch (e) {}
    if (real.length) return sortClustersByPointer(dedupeNestedClusters(real));
    try {
      document.querySelectorAll(FIELD_SELECTOR).forEach(function(el) {
        if (!isVisibleControl(el) || looksLikeSearchBox(el)) return;
        var r = el.getBoundingClientRect();
        if (r.bottom < 0 || r.top > window.innerHeight) return;
        var cluster = divClusterFor(el);
        if (cluster) div.push(cluster);
      });
    } catch (e) {}
    return sortClustersByPointer(dedupeNestedClusters(div));
  }

  // div 布局（很多 SPA 没有 <form>）：以锚定字段为中心按"视觉相邻"聚成一簇，
  // 遇到纵向断层（另一个分区）或换栏就停，避免把整页输入框当成一张表
  function divClusterFor(anchor) {
    var all = [];
    try {
      document.querySelectorAll(FIELD_SELECTOR).forEach(function(el) {
        if (!isVisibleControl(el)) return;
        if (looksLikeSearchBox(el)) return;  // 搜索框不参与聚簇
        all.push(el);
      });
    } catch (e) {}
    if (all.length < 2) return null;
    var ar = anchor.getBoundingClientRect();
    var picked = [anchor];
    var top = ar.top, bottom = ar.bottom, changed = true, guard = 0;
    while (changed && guard++ < 6) {
      changed = false;
      all.forEach(function(el) {
        if (picked.indexOf(el) !== -1) return;
        var r = el.getBoundingClientRect();
        if (r.bottom < top - CLUSTER_GAP_PX || r.top > bottom + CLUSTER_GAP_PX) return;
        if (r.right < ar.left - CLUSTER_CROSS_COLUMN_PX || r.left > ar.right + CLUSTER_CROSS_COLUMN_PX) return;
        picked.push(el);
        top = Math.min(top, r.top);
        bottom = Math.max(bottom, r.bottom);
        changed = true;
      });
    }
    if (picked.length < 2) return null;
    return { container: commonAncestorOf(picked) || anchor.parentElement, controls: picked };
  }

  function fieldClusterFor(anchor) {
    if (!anchor || !anchor.isConnected) return null;
    var realForm = anchor.closest('form, [role="form"]');
    if (realForm) {
      var controls = getVisibleControls(realForm);
      if (controls.length >= 1) return { container: realForm, controls: controls };
    }
    return divClusterFor(anchor);
  }

  function shortFieldName(field) {
    if (!field) return '';
    var s = field.questionSummary || field.labelSummary || field.label || field.placeholder || field.name || '';
    return String(s).replace(/\s+/g, ' ').trim().slice(0, 24);
  }

  function describeFields(fields) {
    if (!fields || !fields.length) return '未命名字段';
    var names = fields.map(shortFieldName).filter(Boolean).slice(0, 3);
    return (names.length ? names.join(' / ') : '未命名字段') + '，共 ' + fields.length + ' 个字段';
  }

  // 光标停在"看得见但填不进去"的控件上时，说明为什么不能填；
  // 这类情况不能落到随处问，否则用户点进一个输入框按快捷键却看到提问面板，与随处问的触发条件不符。
  function unfillableControlReason(el) {
    if (!el || !el.tagName) return '';
    var tag = el.tagName;
    if (tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT' && !el.isContentEditable) return '';
    if (el.disabled) return 'disabled';
    if (el.readOnly) return 'readonly';
    if (tag === 'INPUT' && String(el.type || '').toLowerCase() === 'password') return 'password';
    if (isSensitiveField(el)) return 'sensitive';
    if (tag === 'INPUT') {
      var type = String(el.type || 'text').toLowerCase();
      if (type === 'file') return 'file';
      if (['hidden', 'submit', 'button', 'reset', 'image'].indexOf(type) !== -1) return 'nontext';
    }
    return '';
  }

  function blockedControlMessage(reason) {
    if (reason === 'password') return '这是密码框，插件不会自动填密码；点进要填的普通字段再按快捷键';
    if (reason === 'sensitive') return '这是验证码/卡号类敏感字段，插件不会自动填；点进要填的普通字段再按快捷键';
    if (reason === 'readonly') return '这个输入框是只读的，填不进去；点进可编辑的字段再按快捷键';
    if (reason === 'disabled') return '这个输入框已被禁用；点进可编辑的字段再按快捷键';
    if (reason === 'file') return '这是文件上传框，插件只填文字类字段';
    return '这个控件不能填文字；点进要填的输入框再按快捷键';
  }

  // 鼠标正停在哪个可填控件上。界面给某张表加了高亮/按钮，本质上就是"指针指着这张表"，
  // 所以快捷键必须能读到同一个信号，否则会出现"已经识别却提示没有表单"。
  function pointerFieldUnderCursor() {
    if (!lastPointer.at || Date.now() - lastPointer.at > 5000) return null;
    if (typeof lastPointer.x !== 'number' || typeof lastPointer.y !== 'number') return null;
    var el = null;
    try { el = document.elementFromPoint(lastPointer.x, lastPointer.y); } catch (e) { return null; }
    if (!el || !el.closest) return null;
    // 指针可能正停在我们自己浮出来的按钮/弹窗上：那不算指着某个输入框
    if (el.closest('.aff-btn, .aff-preview-overlay, .aff-form-picker, .aff-toast')) return null;
    var field = el.closest(FIELD_SELECTOR);
    if (!field || !isFillableElement(field)) return null;
    return field;
  }

  function resolveFillTarget() {
    var active = document.activeElement;
    var anchor = (active && active.closest && isFillableElement(active)) ? active.closest(FIELD_SELECTOR) : null;
    if (!anchor && lastFocusedInput && lastFocusedInput.isConnected && isFillableElement(lastFocusedInput) &&
        (Date.now() - lastFocusAt) < FOCUS_ANCHOR_TTL_MS) {
      anchor = lastFocusedInput;
    }
    if (anchor && anchor.isConnected) {
      // 搜索框也是输入框：光标点进去就是明确要填它，只填这一格，不往旁边聚簇。
      // 聚簇阶段才把它排除，避免页面顶部搜索栏被合并进下面的业务表单。
      if (looksLikeSearchBox(anchor)) return { kind: 'single', anchor: anchor, confidence: 'high' };
      var cluster = fieldClusterFor(anchor);
      if (cluster && cluster.controls && cluster.controls.length >= 2) {
        return { kind: 'cluster', anchor: anchor, cluster: cluster, confidence: 'high' };
      }
      return { kind: 'single', anchor: anchor, confidence: 'high' };
    }
    // 鼠标停在某个输入框上（哪怕没聚焦）：指针指着的那张表就是目标。
    // 这一步和界面的高亮/按钮用同一个信号，快捷键不会"看得见却填不了"。
    var hoveredField = pointerFieldUnderCursor();
    if (hoveredField && hoveredField.isConnected) {
      if (looksLikeSearchBox(hoveredField)) return { kind: 'single', anchor: hoveredField, confidence: 'hover' };
      var pointerCluster = fieldClusterFor(hoveredField);
      if (pointerCluster && pointerCluster.controls && pointerCluster.controls.length >= 2) {
        return { kind: 'cluster', anchor: hoveredField, cluster: pointerCluster, confidence: 'hover' };
      }
      return { kind: 'single', anchor: hoveredField, confidence: 'hover' };
    }
    // 鼠标正停在这张表上（界面已经给它加了彩色边框和 AI 按钮）：用户指着它按快捷键，
    // 就是在说"填这张"。光标锚点优先，其次才是鼠标停留位置，然后才退到"页面唯一表单"。
    if (activeForm && activeForm.isConnected) {
      // 密码/验证码/只读等不可填控件不能算"要填的目标"，否则会白发一次模型请求
      var hoveredControls = getVisibleControls(activeForm).filter(function(el) {
        return unfillableControlReason(el) === '';
      });
      if (hoveredControls.length === 1) {
        return { kind: 'single', anchor: hoveredControls[0], confidence: 'hover' };
      }
      if (hoveredControls.length >= 1) {
        var hoverCluster = fieldClusterFor(hoveredControls[0]);
        return {
          kind: 'cluster',
          anchor: hoveredControls[0],
          cluster: hoverCluster || { container: activeForm, controls: hoveredControls },
          confidence: 'hover',
        };
      }
    }
    var containers = collectVisibleFieldClusters();
    if (containers.length === 1) {
      return { kind: 'cluster', cluster: containers[0], confidence: 'medium' };
    }
    if (containers.length > 1) {
      return { kind: 'ambiguous', candidates: containers, confidence: 'low' };
    }
    // 页面上没有可填字段，但光标确实停在某个输入控件里：明确说清为什么填不了，不要弹随处问
    var blockedReason = unfillableControlReason(active);
    if (blockedReason) {
      return { kind: 'blocked', anchor: active, reason: blockedReason, confidence: 'low' };
    }
    return null;
  }

  function dummyFillButton() {
    return {
      classList: { add: function() {}, remove: function() {}, contains: function() { return false; } },
      getAttribute: function() { return null; },
      setAttribute: function() {},
      innerHTML: '',
      title: '',
    };
  }

  function fillResolvedTarget(target) {
    var form, controls = null, singleEl = null;
    if (target.kind === 'blocked') {
      showToast(blockedControlMessage(target.reason), true);
      return;
    }
    if (target.kind === 'cluster') {
      form = target.cluster.container;
      controls = target.cluster.controls;
    } else {
      singleEl = target.anchor;
      form = singleEl.closest('form, [role="form"]') || findFormContainer(singleEl) || singleEl.parentElement;
    }
    if (!form) {
      showToast('未检测到可填充的表单', true);
      return;
    }
    var surveyMode = looksLikeSurvey(form);
    var fields = surveyMode ? extractSurveyFields(form) : extractFields(form, controls);
    if (!fields || !fields.length) {
      showToast('未检测到可填充的表单字段', true);
      return;
    }
    if (target.confidence === 'medium') showToast('已定位到：' + describeFields(fields));
    triggerGlow(form, controls);
    handleFill(form, dummyFillButton(), singleEl, surveyMode, controls);
  }

  function closeFormPicker() {
    if (!formPickerEl) return;
    formPickerEl.remove();
    formPickerEl = null;
  }

  function renderFormPickerSelection() {
    if (!formPickerEl) return;
    var items = formPickerEl.querySelectorAll('.aff-picker-item');
    for (var i = 0; i < items.length; i++) {
      items[i].classList.toggle('aff-picker-item-active', i === formPickerIndex);
    }
  }

  function pickFormFromPicker(candidates) {
    var chosen = candidates[formPickerIndex];
    if (!chosen) return;
    closeFormPicker();
    fillResolvedTarget({ kind: 'cluster', cluster: chosen, confidence: 'low' });
  }

  function openFormPicker(candidates) {
    closeFormPicker();
    var list = candidates.slice(0, 4);
    var panel = document.createElement('div');
    panel.className = 'aff-form-picker';
    var rows = '';
    list.forEach(function(c, i) {
      var fields = extractFields(c.container, c.controls);
      rows += '<div class="aff-picker-item" data-i="' + i + '" title="' + escapeHtml(describeFields(fields)) + '">' +
        '<span class="aff-picker-index">' + (i + 1) + '</span>' +
        '<span class="aff-picker-title">' + escapeHtml(describeFields(fields)) + '</span>' +
        '</div>';
    });
    panel.innerHTML = '<div class="aff-picker-head">检测到 ' + candidates.length + ' 个表单，填哪一个？</div>' +
      rows +
      '<div class="aff-picker-foot">↑↓ 选择 · Enter 填充 · Esc 取消</div>';
    panel.__affCandidates = list;
    document.body.appendChild(panel);
    formPickerEl = panel;
    formPickerIndex = 0;
    renderFormPickerSelection();
    var fresh = lastPointer.at && (Date.now() - lastPointer.at) < 5000;
    var x = fresh ? lastPointer.x : (window.innerWidth - 340);
    var y = fresh ? lastPointer.y : 120;
    var pr = panel.getBoundingClientRect();
    panel.style.left = Math.max(8, Math.min(window.innerWidth - pr.width - 8, x + 12)) + 'px';
    panel.style.top = Math.max(8, Math.min(window.innerHeight - pr.height - 8, y + 12)) + 'px';
    panel.addEventListener('mousemove', function(e) {
      var item = e.target.closest ? e.target.closest('.aff-picker-item') : null;
      if (!item) return;
      var i = Number(item.getAttribute('data-i'));
      if (i === formPickerIndex) return;
      formPickerIndex = i;
      renderFormPickerSelection();
      triggerGlow(list[i].container, list[i].controls);
    });
    panel.addEventListener('click', function(e) {
      var item = e.target.closest ? e.target.closest('.aff-picker-item') : null;
      if (!item) return;
      formPickerIndex = Number(item.getAttribute('data-i'));
      pickFormFromPicker(list);
    });
  }

  document.addEventListener('keydown', function(e) {
    if (e.key === 'Escape') {
      if (formPickerEl) {
        e.preventDefault();
        e.stopPropagation();
        closeFormPicker();
        return;
      }
      if (activePreviewCleanup) {
        e.preventDefault();
        e.stopPropagation();
        activePreviewCleanup();
        return;
      }
      if (inlineSuggestDropdown) hideInlineSuggest();
      return;
    }
    if (!formPickerEl) return;
    var list = formPickerEl.__affCandidates || [];
    if (!list.length) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      e.stopPropagation();
      formPickerIndex = (formPickerIndex + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length;
      renderFormPickerSelection();
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      pickFormFromPicker(list);
    }
  }, true);

  var inlineSuggestTimer = null;
  var inlineSuggestSeq = 0;
  var inlineSuggestTarget = null;
  var inlineSuggestDropdown = null;
  var inlineSuggestPositionTarget = null;

  function cancelInlineSuggestTimer() {
    if (inlineSuggestTimer) clearTimeout(inlineSuggestTimer);
    inlineSuggestTimer = null;
  }

  function isInlineSuggestField(el) {
    if (!el || !el.closest || el.disabled || el.readOnly || isSensitiveField(el)) return false;
    if (el.isContentEditable) return true;
    var tag = el.tagName;
    if (tag === 'TEXTAREA') return true;
    if (tag !== 'INPUT') return false;
    var t = String(el.type || 'text').toLowerCase();
    return ['text', 'email', 'tel', 'url', 'number'].indexOf(t) !== -1;
  }

  function isElementActuallyVisible(el) {
    if (!el || !el.getBoundingClientRect) return false;
    var style = window.getComputedStyle(el);
    if (!style || style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity || 1) === 0) return false;
    var rect = el.getBoundingClientRect();
    return rect.width > 1 && rect.height > 1;
  }

  function rectsAreNear(a, b) {
    if (!a || !b) return false;
    var margin = 24;
    return b.bottom >= a.top - margin &&
      b.top <= a.bottom + 260 &&
      b.right >= a.left - margin &&
      b.left <= a.right + margin;
  }

  function pageHasOwnSuggestions(el) {
    if (!el || !el.getBoundingClientRect) return false;
    if (el.getAttribute('list')) return true;
    var role = String(el.getAttribute('role') || '').toLowerCase();
    if (role === 'combobox') return true;
    var ariaAutocomplete = String(el.getAttribute('aria-autocomplete') || '').toLowerCase();
    if (ariaAutocomplete && ariaAutocomplete !== 'none') return true;
    if (el.getAttribute('aria-haspopup') && el.getAttribute('aria-haspopup') !== 'false') return true;
    var controls = (el.getAttribute('aria-controls') || '').trim();
    if (controls) {
      var controlled = document.getElementById(controls);
      if (controlled && isElementActuallyVisible(controlled)) return true;
    }
    if (el.getAttribute('aria-expanded') === 'true') return true;

    var container = el.closest('[role="combobox"], .autocomplete, .auto-complete, .autosuggest, .typeahead, .select2, .ant-select, .el-select, .v-select, .react-select, [class*="autocomplete"], [class*="autosuggest"], [class*="typeahead"]');
    if (container && container !== el) return true;

    var inputRect = el.getBoundingClientRect();
    var popupSelector = [
      '[role="listbox"]',
      '[role="menu"]',
      '[role="tree"]',
      '[data-popper-placement]',
      '.ui-autocomplete',
      '.autocomplete',
      '.autosuggest',
      '.typeahead',
      '.select2-dropdown',
      '.ant-select-dropdown',
      '.el-select-dropdown',
      '.van-popup',
      '.v-menu__content',
      '.react-autosuggest__suggestions-container',
      '[class*="autocomplete"]',
      '[class*="autosuggest"]',
      '[class*="typeahead"]'
    ].join(',');
    var popups = Array.prototype.slice.call(document.querySelectorAll(popupSelector));
    for (var i = 0; i < popups.length; i++) {
      var popup = popups[i];
      if (popup.closest && popup.closest('.aff-inline-suggest')) continue;
      if (!isElementActuallyVisible(popup)) continue;
      if (rectsAreNear(inputRect, popup.getBoundingClientRect())) return true;
    }
    return false;
  }

  function hideInlineSuggest() {
    cancelInlineSuggestTimer();
    inlineSuggestSeq++;
    inlineSuggestTarget = null;
    inlineSuggestPositionTarget = null;
    removeInlineSuggestDropdown();
  }

  function removeInlineSuggestDropdown() {
    if (inlineSuggestDropdown && inlineSuggestDropdown.parentNode) {
      inlineSuggestDropdown.parentNode.removeChild(inlineSuggestDropdown);
    }
    inlineSuggestDropdown = null;
  }

  function positionInlineSuggest(dropdown, target) {
    if (!dropdown || !target || !target.getBoundingClientRect) return;
    var rect = target.getBoundingClientRect();
    var minWidth = Math.max(220, Math.min(420, rect.width || 220));
    var width = Math.min(Math.max(minWidth, rect.width || minWidth), window.innerWidth - 16);
    var left = Math.min(Math.max(8, rect.left), Math.max(8, window.innerWidth - width - 8));
    dropdown.style.width = width + 'px';
    dropdown.style.left = left + window.scrollX + 'px';
    dropdown.style.top = rect.bottom + window.scrollY + 6 + 'px';
  }

  function renderInlineSuggest(target, items, form, field) {
    if (!target || !items || !items.length) return;
    if (pageHasOwnSuggestions(target)) return;
    removeInlineSuggestDropdown();
    inlineSuggestPositionTarget = target;
    inlineSuggestTarget = target;
    var dropdown = document.createElement('div');
    dropdown.className = 'aff-inline-suggest';
    dropdown.setAttribute('role', 'listbox');
    dropdown.setAttribute('aria-label', 'AI 推荐内容');
    items.slice(0, 5).forEach(function(item) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'aff-inline-suggest-item';
      btn.setAttribute('role', 'option');
      btn.dataset.value = String(item.value || '');
      var valueSpan = document.createElement('span');
      valueSpan.className = 'aff-inline-suggest-value';
      valueSpan.textContent = String(item.value || '');
      var sourceSpan = document.createElement('span');
      sourceSpan.className = 'aff-inline-suggest-source';
      sourceSpan.textContent = item.source || '推荐';
      btn.appendChild(valueSpan);
      btn.appendChild(sourceSpan);
      btn.addEventListener('mousedown', function(ev) {
        ev.preventDefault();
      });
      btn.addEventListener('click', function() {
        var value = btn.dataset.value || '';
        applyFill([field], { '0': value }, form);
        hideInlineSuggest();
      });
      dropdown.appendChild(btn);
    });
    document.body.appendChild(dropdown);
    inlineSuggestDropdown = dropdown;
    positionInlineSuggest(dropdown, target);
  }

  function renderInlineSuggestStatus(target, text, pending) {
    if (!target || !text || pageHasOwnSuggestions(target)) return;
    removeInlineSuggestDropdown();
    inlineSuggestPositionTarget = target;
    inlineSuggestTarget = target;
    var dropdown = document.createElement('div');
    dropdown.className = 'aff-inline-suggest aff-inline-suggest-statusbox';
    dropdown.setAttribute('role', 'status');
    var status = document.createElement('div');
    status.className = 'aff-inline-suggest-status' + (pending ? ' aff-inline-suggest-status-pending' : '');
    if (pending) {
      var spinner = document.createElement('span');
      spinner.className = 'aff-inline-suggest-spinner';
      status.appendChild(spinner);
    }
    var copy = document.createElement('span');
    copy.textContent = text;
    status.appendChild(copy);
    dropdown.appendChild(status);
    document.body.appendChild(dropdown);
    inlineSuggestDropdown = dropdown;
    positionInlineSuggest(dropdown, target);
  }

  function renderTemporaryInlineStatus(target, text) {
    renderInlineSuggestStatus(target, text, false);
    var seq = inlineSuggestSeq;
    setTimeout(function() {
      if (seq === inlineSuggestSeq && inlineSuggestDropdown && inlineSuggestTarget === target) hideInlineSuggest();
    }, 2600);
  }

  function addInlineCandidate(items, value, source) {
    if (value === undefined || value === null) return;
    var text = String(value).trim();
    if (!text) return;
    var norm = text.toLowerCase();
    if (items.some(function(item) { return String(item.value || '').trim().toLowerCase() === norm; })) return;
    items.push({ value: text, source: source });
  }

  function getInlineProfileSuggestions(field, profile) {
    var items = [];
    var fieldNorm = normalizeFieldKey([
      field && field.label,
      field && field.questionText,
      field && field.placeholder,
      field && field.name,
      field && field.id
    ].filter(Boolean).join(' '));
    if (!fieldNorm) return items;
    Object.keys(profile || {}).forEach(function(key) {
      if (isSensitiveProfileKey(key) || isPasswordProfileKey(key)) return;
      var value = profile[key];
      if (value === undefined || value === null || String(value).trim() === '') return;
      var keyNorm = normalizeFieldKey(key);
      if (!keyNorm) return;
      if (fieldNorm.indexOf(keyNorm) !== -1 || keyNorm.indexOf(fieldNorm) !== -1) {
        addInlineCandidate(items, value, '档案');
      }
    });
    return items;
  }

  function scheduleInlineSuggest(input) {
    cancelInlineSuggestTimer();
    inlineSuggestSeq++;
    if (!settingsLoaded || !isEnabled || !inlineSuggestEnabled || !isInlineSuggestField(input)) {
      hideInlineSuggest();
      return;
    }
    if (pageHasOwnSuggestions(input)) {
      hideInlineSuggest();
      return;
    }
    inlineSuggestTarget = input;
    var seq = inlineSuggestSeq;
    inlineSuggestTimer = setTimeout(function() {
      inlineSuggestTimer = null;
      if (seq !== inlineSuggestSeq || inlineSuggestTarget !== input) return;
      if (document.activeElement !== input) return;
      runInlineSuggest(input, seq);
    }, INLINE_SUGGEST_DELAY_MS);
  }

  function rescheduleInlineSuggestForActiveElement() {
    var active = document.activeElement;
    var input = active && active.closest ? active.closest('input, textarea, select, [contenteditable="true"], [contenteditable="plaintext-only"]') : null;
    if (input) scheduleInlineSuggest(input);
  }

  async function runInlineSuggest(input, seq) {
    try {
      if (!input || document.activeElement !== input || pageHasOwnSuggestions(input)) return;
      var form = input.closest('form, [role="form"]') || findSurveyContainer(input) || findFormContainer(input);
      if (!form) return;
      var allFields = extractFields(form);
      var field = pickFieldForElement(allFields, input, form, false);
      if (!field) return;
      if (isPasswordFieldDescriptor(field) || isSensitiveFieldDescriptor(field)) return;
      var localData = await new Promise(function(resolve) {
        chrome.storage.local.get(['profile', 'apiKey'], function(d) { resolve(d || {}); });
      });
      if (seq !== inlineSuggestSeq || document.activeElement !== input) return;
      var profile = localData.profile || {};
      var candidates = getInlineProfileSuggestions(field, profile);
      var storage = await chrome.storage.sync.get(['apiEndpoint', 'apiModel', 'apiProvider', 'locationContext', 'licenseKey']);
      storage.apiKey = localData.apiKey || '';
      if (seq !== inlineSuggestSeq || document.activeElement !== input) return;
      renderInlineSuggestStatus(input, 'AI 检测中...', true);
      var aiErrorMessage = '';
      var inlineStatus = await getAiConfigStatus();
      if (seq !== inlineSuggestSeq || document.activeElement !== input) return;
      if (inlineStatus && inlineStatus.ready) {
        try {
          var profileForAI = profileWithoutSensitiveValues(profile);
          var rawResult = await callAI(storage, [field], profileForAI, true, false);
          var result = normalizeResultKeys([field], rawResult);
          filterSensitiveResults([field], result, profile);
          if (result && result['0'] !== undefined && result['0'] !== null) {
            candidates = candidates.filter(function(item) { return String(item.value).trim() !== String(result['0']).trim(); });
            candidates.unshift({ value: String(result['0']).trim(), source: 'AI' });
          }
        } catch (err) {
          var msg = err && err.message ? err.message : String(err || '');
          aiErrorMessage = inlineSuggestErrorText(msg);
          console.warn('[AIFF] inline suggest failed:', msg);
        }
      } else {
        aiErrorMessage = aiConfigProblemText(inlineStatus);
      }
      if (seq !== inlineSuggestSeq || document.activeElement !== input) return;
      if (candidates.length) {
        renderInlineSuggest(input, candidates, form, field);
      } else {
        renderTemporaryInlineStatus(input, aiErrorMessage || '暂无推荐');
      }
    } catch (err) {
      console.warn('[AIFF] inline suggest error:', err && err.message ? err.message : err);
    }
  }

  function inlineSuggestErrorText(message) {
    var msg = String(message || '');
    if (/quota_exhausted|rate_limited/.test(msg)) return 'AI 推荐次数已用完';
    if (/pro_required|license_revoked|license_expired|license_not_activated|device_not_bound|device_mismatch|revoked|expired/.test(msg)) return 'AI 联想需要可用 Pro 权益';
    if (/api key|authentication|unauthorized|401|403/i.test(msg)) return 'AI 联想请求失败，请检查 API 配置';
    return 'AI 联想请求失败';
  }

  document.addEventListener('focusin', function(e) {
    if (!isEnabled) return;
    var input = e.target.closest('input, textarea, select, [contenteditable="true"], [contenteditable="plaintext-only"]');
    if (!input) return;
    var t = input.type;
    if (t === 'hidden' || t === 'submit' || t === 'button' || t === 'reset') return;
    if (isSensitiveField(input)) return;
    scheduleInlineSuggest(input);
    if (activeForm && activeForm.contains(e.target)) return;
    var container = input.closest('form, [role="form"]');
    if (!container) container = findSurveyContainer(input);
    if (!container) container = findFormContainer(input);
    if (!container || container === activeForm) return;
    hideButton();
    showButtonForForm(container);
  });

  document.addEventListener('contextmenu', function(e) {
    var target = e.target;
    lastRightClickedField = target && target.closest ? target.closest(FIELD_SELECTOR) : null;
  }, true);

  // 快捷键的唯一可信锚点：光标。捕获阶段挂载，避免被页面自己的 focusin 处理打断
  document.addEventListener('focusin', function(e) {
    var el = e.target && e.target.closest ? e.target.closest(FIELD_SELECTOR) : null;
    // 密码/验证码/只读之类不可填的控件不能当锚点：否则光标停在密码框上、页面又没有其他字段时，
    // 会被当成"要填这一格"，既不该填也不该弹随处问
    if (!el || !isFillableElement(el)) return;
    lastFocusedInput = el;
    lastFocusAt = Date.now();
  }, true);

  document.addEventListener('mousemove', function(e) {
    lastPointer.x = e.clientX;
    lastPointer.y = e.clientY;
    lastPointer.at = Date.now();
  }, { passive: true, capture: true });

  // 悬浮识别：鼠标停到任意可填控件上，就把"它所属的那张表"当成目标。
  // div 布局的表单没有 <form>，之前只给 form/[role=form] 挂了 mouseenter，
  // 结果这类表单悬浮时既不高亮也不认目标，快捷键就提示"没找到表单"。
  var lastHoverContainerAt = 0;
  document.addEventListener('pointerover', function(e) {
    if (!isEnabled) return;
    var el = e.target && e.target.closest ? e.target.closest(FIELD_SELECTOR) : null;
    if (!el || !isFillableElement(el)) return;
    if (activeForm && activeForm.contains(el)) return;
    var container = el.closest('form, [role="form"]');
    if (!container) {
      var cluster = fieldClusterFor(el);
      container = (cluster && cluster.container) || null;
      if (!container) {
        var walked = findFormContainer(el);
        container = walked && walked !== document.body ? walked : null;
      }
    }
    if (!container || container === document.body || container === document.documentElement) return;
    var now = Date.now();
    if (now - lastHoverContainerAt < 120) return;
    lastHoverContainerAt = now;
    showButtonForForm(container);
  }, true);

  let scrollTicking = false;
  window.addEventListener('scroll', () => {
    if (!scrollTicking) {
      requestAnimationFrame(() => {
        if (currentBtn && activeForm) positionButton(currentBtn, activeForm);
        if (inlineSuggestDropdown && inlineSuggestPositionTarget) positionInlineSuggest(inlineSuggestDropdown, inlineSuggestPositionTarget);
        scrollTicking = false;
      });
      scrollTicking = true;
    }
  }, { passive: true });

  window.addEventListener('resize', () => {
    if (currentBtn && activeForm) positionButton(currentBtn, activeForm);
    if (inlineSuggestDropdown && inlineSuggestPositionTarget) positionInlineSuggest(inlineSuggestDropdown, inlineSuggestPositionTarget);
  });

  document.addEventListener('input', function(e) {
    var input = e.target && e.target.closest ? e.target.closest('input, textarea, [contenteditable="true"], [contenteditable="plaintext-only"]') : null;
    if (input && input === inlineSuggestTarget) hideInlineSuggest();
  }, true);

  document.addEventListener('focusout', function(e) {
    var target = e.target;
    setTimeout(function() {
      if (inlineSuggestDropdown && target === inlineSuggestTarget && !inlineSuggestDropdown.contains(document.activeElement)) {
        hideInlineSuggest();
      }
    }, 120);
  }, true);

  function isFillableElement(el) {
    if (!el || !el.closest) return false;
    if (el.disabled || el.readOnly || isSensitiveField(el)) return false;
    if (el.isContentEditable) return true;
    var tag = el.tagName;
    if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
    if (tag === 'INPUT') {
      var t = (el.type || '').toLowerCase();
      // 密码框永远不当成可填目标：光标落进去要么明确提示，要么交给同表单的其他字段
      if (t === 'password') return false;
      return ['hidden', 'submit', 'button', 'reset', 'image', 'file'].indexOf(t) === -1;
    }
    return false;
  }

  function pickFieldForElement(fields, el, form, surveyMode) {
    if (!el || !fields || !fields.length) return null;
    if (surveyMode) {
      var allControls = getVisibleControls(form);
      var ci = allControls.indexOf(el);
      if (ci >= 0) {
        for (var i = 0; i < fields.length; i++) {
          var idxs = fields[i].controlIndexes || [];
          if (idxs.indexOf(ci) !== -1) return fields[i];
        }
      }
      return null;
    }
    var rawList = getVisibleControls(form);
    var ri = rawList.indexOf(el);
    if (ri >= 0) {
      for (var j = 0; j < fields.length; j++) {
        if (fields[j].index === ri) return fields[j];
      }
    }
    for (var k = 0; k < fields.length; k++) {
      var name = el.name || el.id || '';
      if (name && (fields[k].name === name || fields[k].id === name)) return fields[k];
    }
    return null;
  }

  // ===== AI Fill Logic =====
  async function handleFill(form, btn, singleEl, surveyModeOverride, controlsOverride) {
    const surveyMode = surveyModeOverride !== undefined ? surveyModeOverride : (btn && btn.getAttribute('data-survey') === '1');
    let fallbackProfile = {};
    const allFields = surveyMode ? extractSurveyFields(form) : extractFields(form, controlsOverride);
    let fields = allFields;
    if (singleEl) {
      const picked = pickFieldForElement(allFields, singleEl, form, surveyMode);
      fields = picked ? [picked] : [];
    }
    if (!fields || fields.length === 0) {
      showToast('未检测到可填充的表单字段', true);
      return;
    }
    btn.classList.add('aff-loading');
    btn.innerHTML = '<span class="aff-spinner"></span> 识别字段...';
    var fillLoading = showFillLoading(surveyMode, fields.length);
    var loadingStage = setTimeout(function() {
      if (btn.classList.contains('aff-loading')) btn.innerHTML = '<span class="aff-spinner"></span> AI 生成中...';
      setFillLoadingText(
        fillLoading,
        surveyMode ? 'AI \u6b63\u5728\u751f\u6210\u4f5c\u7b54...' : 'AI \u6b63\u5728\u751f\u6210\u586b\u5145\u5185\u5bb9...',
        '\u8bf7\u7a0d\u5019\uff0c\u7ed3\u679c\u4f1a\u81ea\u52a8\u5f39\u51fa'
      );
    }, 400);
    try {
      const storage = await chrome.storage.sync.get(['apiEndpoint','apiModel','apiProvider','aiRecommend','locationContext','licenseKey']);
      const localData = await new Promise(function(resolve) {
        chrome.storage.local.get(['profile', 'apiKey'], function(d) { resolve(d || {}); });
      });
      storage.profile = localData.profile || {};
      storage.apiKey = localData.apiKey || '';
      const profile = storage.profile || {};
      fallbackProfile = profile;
      const localTarget = isLocalAiProvider(storage.apiProvider);
      const aiStatus = await getAiConfigStatus();
      // 后台判定会把"选了本地服务商但地址留空"兜回默认端口，这里补上，别让空地址一路传到请求里
      if (aiStatus && aiStatus.ready && aiStatus.endpoint && !String(storage.apiEndpoint || '').trim()) {
        storage.apiEndpoint = aiStatus.endpoint;
      }
      // 状态由后台统一判定；查不到状态时先按"可尝试"处理，真失败会走模型异常降级
      const missingConfigReason = aiStatus && aiStatus.ready ? '' : (aiStatus ? aiConfigProblemText(aiStatus) : '');
      if (missingConfigReason) {
        const filled = await finishWithLocalProfile(fields, form, btn, profile, surveyMode, missingConfigReason, controlsOverride);
        if (!filled) showToast(missingConfigReason + (surveyMode ? '，问卷作答需要模型' : '，档案里也没有可匹配的内容'), true);
        return;
      }
      const profileForAI = profileWithoutSensitiveValues(profile);
      const aiRecommendOn = storage.aiRecommend === true;
      const recommendMode = surveyMode || aiRecommendOn;
      console.log('[AIFF] Profile sent to AI:', JSON.stringify(redactProfileForLog(profileForAI)));
      let effectiveRecommendMode = recommendMode;
      let rawResult;
      setFillLoadingText(
        fillLoading,
        surveyMode ? 'AI \u6b63\u5728\u751f\u6210\u4f5c\u7b54...' : 'AI \u6b63\u5728\u751f\u6210\u586b\u5145\u5185\u5bb9...',
        surveyMode ? ('\u6b63\u5728\u5904\u7406 ' + fields.length + ' \u4e2a\u9898\u76ee') : ('\u6b63\u5728\u5904\u7406 ' + fields.length + ' \u4e2a\u5b57\u6bb5')
      );
      try {
        rawResult = await callAI(storage, fields, profileForAI, recommendMode, surveyMode);
      } catch (err) {
        const msg = err && err.message ? err.message : '';
        const quotaLike = /(quota_exhausted|rate_limited|pro_required|license_revoked|license_expired|license_not_activated|device_not_bound|device_mismatch|revoked|expired)/.test(msg);
        if (!surveyMode && recommendMode && aiRecommendOn && quotaLike) {
          showToast(/(pro_required|license_revoked|license_expired|license_not_activated|device_not_bound|device_mismatch|revoked|expired)/.test(msg) ? 'Pro 权益不可用，已切换为档案匹配填充' : 'AI 推荐次数已用完，已切换为档案匹配填充', false);
          effectiveRecommendMode = false;
          setFillLoadingText(fillLoading, '\u6b63\u5728\u6539\u7528\u6863\u6848\u5339\u914d...', '\u5df2\u4e3a\u4f60\u5207\u6362\u5230\u53ef\u7528\u65b9\u5f0f');
          try {
            rawResult = await callAI(storage, fields, profileForAI, false, false);
          } catch (retryErr) {
            const retryReason = '模型不可用（' + friendlyModelError(retryErr && retryErr.message) + '）';
            const filledLocal = await finishWithLocalProfile(fields, form, btn, profile, surveyMode, retryReason, controlsOverride);
            if (!filledLocal) showToast(retryReason + '，档案里也没有可匹配的内容', true);
            return;
          }
        } else {
          // 任何模型侧失败（连不上、超时、Key 失效、返回无法解析）都不再报错，直接降级本地档案匹配
          const reason = '模型不可用（' + friendlyModelError(msg) + '）';
          console.warn('[AIFF] model call failed, falling back to local profile match:', msg);
          const filledLocal = await finishWithLocalProfile(fields, form, btn, profile, surveyMode, reason, controlsOverride);
          if (!filledLocal) showToast(reason + (surveyMode ? '，问卷作答需要模型' : '，档案里也没有可匹配的内容'), true);
          return;
        }
      }
      const result = normalizeResultKeys(fields, rawResult);
      // 模型偶尔会给出一组备选（数组）：第一个当默认填入值，其余留给预览下拉
      const aiCandidates = {};
      Object.keys(result).forEach(function(k) {
        var v = result[k];
        if (!Array.isArray(v)) return;
        var list = v.map(function(x) { return String(x == null ? '' : x).trim(); }).filter(Boolean);
        result[k] = list[0] || '';
        if (list.length > 1) aiCandidates[k] = list;
        if (!result[k]) delete result[k];
      });
      filterPasswordResults(fields, result, profile);
      mergePasswordProfileResults(fields, result, profile);
      filterSensitiveResults(fields, result, profile);
      mergeSensitiveProfileResults(fields, result, profile);
      if (!result || Object.keys(result).length === 0) {
        const filledLocal = await finishWithLocalProfile(fields, form, btn, profile, surveyMode, '模型没有返回可用结果', controlsOverride);
        if (!filledLocal) showToast('模型没有返回可用结果' + (surveyMode ? '，问卷作答需要模型' : '，档案里也没有可匹配的内容'), true);
        return;
      }
      if (!surveyMode && !effectiveRecommendMode && aiRecommendOn) {
        const profileVals = Object.keys(profile).map(function(k) { return profile[k]; }).filter(function(v) { return v && String(v).length > 0; });
        Object.keys(result).forEach(function(k) {
          if (!profileVals.some(function(pv) { return pv === result[k]; })) delete result[k];
        });
        if (Object.keys(result).length === 0) {
          showToast('档案中没有匹配字段', true);
          return;
        }
      }
      if (previewMode) {
        hideFillLoading(fillLoading);
        fillLoading = null;
        await showPreview(fields, result, form, btn, profile, surveyMode, {
          target: '目标表单：' + describeFields(fields),
          candidates: surveyMode ? {} : candidatesForResult(mergeCandidateMaps(buildLocalProfileCandidates(fields, profile), aiCandidates), result),
        });
      } else {
        applyFill(fields, result, form, controlsOverride);
        if (!surveyMode) autoLearnFromAI(result, profile, fields);
        incrementDailyCount();
        if (!surveyMode) attachLearningListener(form);
        showToast('已填充 ' + Object.keys(result).length + ' 个字段', false, undoLastFill);
      }
    } catch (err) {
      console.error('AI Form Filler error:', err);
      // 兜底：连异常分支也优先尝试本地档案匹配，避免用户只看到一个红色报错
      let filledLocal = false;
      try {
        filledLocal = await finishWithLocalProfile(fields, form, btn, fallbackProfile, surveyMode, '模型不可用（' + friendlyModelError(err && err.message) + '）', controlsOverride);
      } catch (fallbackErr) {
        console.warn('[AIFF] local fallback failed:', fallbackErr && fallbackErr.message ? fallbackErr.message : fallbackErr);
      }
      if (!filledLocal) showToast('填充失败: ' + ((err && err.message) || '未知错误'), true);
    } finally {
      clearTimeout(loadingStage);
      hideFillLoading(fillLoading);
      resetButton(btn, surveyMode);
    }
  }

  async function callAI(storage, fields, profile, recommendMode, surveyMode) {
    return new Promise(function(resolve, reject) {
      function doSend() {
        chrome.runtime.sendMessage({
          type: 'callAI',
          aiRecommend: recommendMode,
          apiEndpoint: storage.apiEndpoint,
          apiProvider: storage.apiProvider,
          apiKey: storage.apiKey,
          apiModel: storage.apiModel,
          locationContext: storage.locationContext === true,
          fields: fields,
          profile: profile,
          surveyMode: surveyMode === true,
        }, function(response) {
          var err = chrome.runtime.lastError;
          if (err) {
            // Context invalidated - extension was reloaded, just ask user to refresh
            if (err.message && err.message.indexOf('context invalidated') !== -1) {
              showToast('插件已更新，请刷新页面后重试 (F5)', true);
              reject(new Error('Extension reloaded. Please refresh the page.'));
            } else {
              reject(new Error(err.message));
            }
          } else if (response && response.error) {
            reject(new Error(response.error));
          } else if (response && response.result) {
            resolve(response.result);
          } else {
            reject(new Error('AI 调用返回异常'));
          }
        });
      }
      doSend();
    });
  }

  function getSelectedText(fallback, opts) {
    var options = opts || {};
    var text = String(fallback || '').trim();
    if (text) return text;
    try {
      var sel = window.getSelection ? window.getSelection() : null;
      text = sel ? String(sel.toString() || '').trim() : '';
    } catch (e) {
      text = '';
    }
    if (text) {
      // Chromium 会把输入框内的选区同步反映到 window.getSelection()，所以"光标在输入框里"时
      // 这段文字其实是编辑选区（很多站点聚焦即全选），不能当成"选中文段"去弹随处问
      if (options.skipInputSelection) {
        var skipActive = document.activeElement;
        if (skipActive && skipActive.tagName &&
            (skipActive.tagName === 'INPUT' || skipActive.tagName === 'TEXTAREA' || skipActive.isContentEditable)) {
          text = '';
        }
      }
      if (text) return text;
    }
    // 快捷键填充时跳过"输入框内选区"这一兜底：光标落在输入框里就是"填表"，不是"随处问"
    if (options.skipInputSelection) return '';
    // 输入框/文本域里的选区不进 window.getSelection，单独兜一次
    try {
      var active = document.activeElement;
      if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA')) {
        var start = typeof active.selectionStart === 'number' ? active.selectionStart : -1;
        var end = typeof active.selectionEnd === 'number' ? active.selectionEnd : -1;
        if (start >= 0 && end > start) text = String(active.value || '').slice(start, end).trim();
      }
    } catch (e) {}
    return String(text || '').trim();
  }

  function collapsePreviewText(text, maxLen) {
    var s = String(text || '').replace(/\s+/g, ' ').trim();
    if (s.length <= maxLen) return s;
    return s.slice(0, maxLen - 1) + '\u2026';
  }

  async function callAskSelectionAI(storage, selectionText) {
    return new Promise(function(resolve, reject) {
      chrome.runtime.sendMessage({
        type: 'askSelectionAI',
        apiEndpoint: storage.apiEndpoint,
        apiProvider: storage.apiProvider,
        apiKey: storage.apiKey,
        apiModel: storage.apiModel,
        selectionText: selectionText,
      }, function(response) {
        var err = chrome.runtime.lastError;
        if (err) {
          if (err.message && err.message.indexOf('context invalidated') !== -1) {
            showToast('\u63d2\u4ef6\u5df2\u66f4\u65b0\uff0c\u8bf7\u5237\u65b0\u9875\u9762\u540e\u91cd\u8bd5 (F5)', true);
            reject(new Error('Extension reloaded. Please refresh the page.'));
          } else {
            reject(new Error(err.message));
          }
        } else if (response && response.error) {
          reject(new Error(response.error));
        } else if (response && response.result) {
          resolve(response.result);
        } else {
          reject(new Error('AI returned an invalid answer.'));
        }
      });
    });
  }

  async function getAskApiStorage() {
    const storage = await chrome.storage.sync.get(['apiEndpoint','apiModel','apiProvider']);
    const localData = await new Promise(function(resolve) {
      chrome.storage.local.get(['apiKey'], function(d) { resolve(d || {}); });
    });
    storage.apiKey = localData.apiKey || '';
    // 本地模型不需要 Key，能用与否统一看后台判定，不再只看 apiKey
    const status = await getAiConfigStatus();
    if (status && !status.ready) {
      throw new Error(aiConfigProblemText(status) + '，请到扩展设置里完成配置');
    }
    if (status && status.endpoint && !String(storage.apiEndpoint || '').trim()) storage.apiEndpoint = status.endpoint;
    if (status && status.model && !String(storage.apiModel || '').trim()) storage.apiModel = status.model;
    if (!status && (!storage.apiKey || !storage.apiEndpoint)) {
      throw new Error('还没有配置模型服务，请到扩展设置里完成配置');
    }
    return storage;
  }

  function renderInlineMarkdown(text) {
    var s = String(text || '');
    var out = '';
    var last = 0;
    s.replace(/`([^`\n]+)`/g, function(match, code, offset) {
      out += escapeHtml(s.slice(last, offset));
      out += '<code class="aff-md-inline-code">' + escapeHtml(code) + '</code>';
      last = offset + match.length;
      return match;
    });
    out += escapeHtml(s.slice(last));
    return out;
  }

  function isMarkdownTableSeparator(line) {
    var cells = String(line || '').trim().replace(/^\|/, '').replace(/\|$/, '').split('|');
    if (cells.length < 2) return false;
    return cells.every(function(cell) {
      return /^:?-{3,}:?$/.test(cell.trim());
    });
  }

  function splitMarkdownTableRow(line) {
    return String(line || '').trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(function(cell) {
      return cell.trim();
    });
  }

  function renderMarkdownTable(lines) {
    var header = splitMarkdownTableRow(lines[0]);
    var bodyRows = lines.slice(2).map(splitMarkdownTableRow);
    var html = '<div class="aff-md-table-wrap"><table class="aff-md-table"><thead><tr>';
    header.forEach(function(cell) {
      html += '<th>' + renderInlineMarkdown(cell) + '</th>';
    });
    html += '</tr></thead><tbody>';
    bodyRows.forEach(function(row) {
      html += '<tr>';
      for (var i = 0; i < header.length; i++) {
        html += '<td>' + renderInlineMarkdown(row[i] || '') + '</td>';
      }
      html += '</tr>';
    });
    html += '</tbody></table></div>';
    return html;
  }

  function renderMarkdownTextBlock(text) {
    var lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
    var html = '';
    var i = 0;
    function isListLine(line) {
      return /^\s*(?:[-*]|\d+\.)\s+/.test(line || '');
    }
    while (i < lines.length) {
      if (!String(lines[i] || '').trim()) {
        i++;
        continue;
      }
      if (i + 1 < lines.length && lines[i].indexOf('|') !== -1 && isMarkdownTableSeparator(lines[i + 1])) {
        var tableLines = [lines[i], lines[i + 1]];
        i += 2;
        while (i < lines.length && lines[i].indexOf('|') !== -1 && String(lines[i]).trim()) {
          tableLines.push(lines[i]);
          i++;
        }
        html += renderMarkdownTable(tableLines);
        continue;
      }
      if (isListLine(lines[i])) {
        html += '<ul class="aff-md-list">';
        while (i < lines.length && isListLine(lines[i])) {
          html += '<li>' + renderInlineMarkdown(lines[i].replace(/^\s*(?:[-*]|\d+\.)\s+/, '')) + '</li>';
          i++;
        }
        html += '</ul>';
        continue;
      }
      var paragraph = [];
      while (i < lines.length && String(lines[i] || '').trim() && !isListLine(lines[i]) && !(i + 1 < lines.length && lines[i].indexOf('|') !== -1 && isMarkdownTableSeparator(lines[i + 1]))) {
        paragraph.push(lines[i]);
        i++;
      }
      html += '<p class="aff-md-p">' + renderInlineMarkdown(paragraph.join('\n')).replace(/\n/g, '<br>') + '</p>';
    }
    return html;
  }

  function renderAskMarkdown(text) {
    var raw = String(text || '').replace(/\r\n?/g, '\n');
    var html = '';
    var last = 0;
    raw.replace(/```([^\n`]*)\n?([\s\S]*?)```/g, function(match, lang, code, offset) {
      html += renderMarkdownTextBlock(raw.slice(last, offset));
      var label = String(lang || '').trim().split(/\s+/)[0];
      html += '<pre class="aff-md-codeblock">';
      if (label) html += '<div class="aff-md-code-lang">' + escapeHtml(label) + '</div>';
      html += '<code>' + escapeHtml(code.replace(/\n$/, '')) + '</code></pre>';
      last = offset + match.length;
      return match;
    });
    html += renderMarkdownTextBlock(raw.slice(last));
    return html || '<p class="aff-md-p"></p>';
  }

  function showAskPreview(selectionText, answer, options) {
    return new Promise(function(resolve) {
      var opts = options || {};
      var composerMode = !!opts.composer;
      var overlay = document.createElement('div');
      overlay.className = 'aff-preview-overlay aff-ask-overlay';
      var renderedAnswer = answer
        ? renderAskMarkdown(answer)
        : (composerMode ? '<p class="aff-md-p">在下面的输入框里写下要问的内容，点「提问」即可获得 AI 回答。</p>' : '');
      overlay.innerHTML = '<div class="aff-preview aff-ask-preview">' +
        '<h3><span class="aff-drag-grip">\u283f</span>\u968f\u5904\u95ee</h3>' +
        '<div class="aff-preview-item aff-ask-item">' +
          '<label class="aff-preview-label" for="aff-ask-question">\u95ee\u9898</label>' +
          '<textarea id="aff-ask-question" class="aff-ask-question" rows="4">' + escapeHtml(selectionText) + '</textarea>' +
          '<button class="aff-copy-btn" data-copy="source" title="\u590d\u5236\u9009\u4e2d\u5185\u5bb9">&#9112;</button>' +
        '</div>' +
        '<div class="aff-preview-item aff-ask-item aff-ask-answer-item">' +
          '<span class="aff-preview-label">AI \u56de\u7b54</span>' +
          '<div class="aff-preview-value aff-ask-answer aff-markdown">' + renderedAnswer + '</div>' +
          '<button class="aff-copy-btn" data-copy="answer" title="\u590d\u5236\u56de\u7b54">&#9112;</button>' +
        '</div>' +
        '<div class="aff-preview-actions">' +
          '<button id="aff-cancel">\u5173\u95ed</button>' +
          '<button id="aff-reanswer">' + (composerMode ? '\u63d0\u95ee' : '\u91cd\u7b54') + '</button>' +
          '<button id="aff-confirm" class="aff-primary">\u590d\u5236\u56de\u7b54</button>' +
        '</div>' +
      '</div>';
      mountTopOverlay(overlay);
      var currentQuestion = selectionText;
      var currentAnswer = answer;
      var closed = false;
      function cleanupActiveAskPreview() { close(false); }
      function close(value) {
        if (closed) return;
        closed = true;
        overlay.remove();
        clearActivePreviewCleanup(cleanupActiveAskPreview);
        resolve(value);
      }
      setActivePreviewCleanup(cleanupActiveAskPreview);
      enablePreviewMinimize(overlay, '\u968f\u5904\u95ee', function() { close(false); });
      makeDraggablePreview(overlay.querySelector('.aff-preview'));
      var questionEl = overlay.querySelector('#aff-ask-question');
      var answerEl = overlay.querySelector('.aff-ask-answer');
      var reanswerBtn = overlay.querySelector('#aff-reanswer');
      var copyAnswerBtn = overlay.querySelector('#aff-confirm');
      if (composerMode) {
        questionEl.placeholder = '输入要问的问题，例如：把这段需求整理成三条验收标准';
      }
      overlay.querySelector('#aff-cancel').onclick = function() { close(false); };
      overlay.querySelector('#aff-confirm').onclick = function() {
        if (!String(currentAnswer || '').trim()) {
          showToast('\u8fd8\u6ca1\u6709 AI \u56de\u7b54', true);
          return;
        }
        navigator.clipboard.writeText(currentAnswer).catch(function() {});
        showToast('\u5df2\u590d\u5236 AI \u56de\u7b54');
      };
      reanswerBtn.onclick = async function(e) {
        e.preventDefault();
        e.stopPropagation();
        if (closed) return;
        var nextQuestion = String(questionEl.value || '').trim();
        if (!nextQuestion) {
          showToast('\u8bf7\u5148\u8f93\u5165\u8981\u8be2\u95ee\u7684\u5185\u5bb9', true);
          return;
        }
        reanswerBtn.disabled = true;
        copyAnswerBtn.disabled = true;
        answerEl.classList.add('aff-ask-answer-loading');
        answerEl.innerHTML = '<p class="aff-md-p">\u6b63\u5728\u91cd\u65b0\u751f\u6210...</p>';
        try {
          const storage = await getAskApiStorage();
          const data = await callAskSelectionAI(storage, nextQuestion);
          currentQuestion = data.question || nextQuestion;
          currentAnswer = data.answer || '';
          questionEl.value = currentQuestion;
          answerEl.innerHTML = renderAskMarkdown(currentAnswer);
          showToast('\u5df2\u91cd\u65b0\u751f\u6210');
        } catch (err) {
          answerEl.innerHTML = renderAskMarkdown(currentAnswer);
          showToast('\u91cd\u7b54\u5931\u8d25: ' + ((err && err.message) || '\u672a\u77e5\u9519\u8bef'), true);
        } finally {
          answerEl.classList.remove('aff-ask-answer-loading');
          reanswerBtn.disabled = false;
          copyAnswerBtn.disabled = false;
        }
      };
      overlay.querySelectorAll('.aff-copy-btn').forEach(function(btn) {
        btn.addEventListener('click', function(e) {
          e.stopPropagation();
          e.preventDefault();
          var value = btn.getAttribute('data-copy') === 'source' ? (questionEl.value || currentQuestion) : currentAnswer;
          navigator.clipboard.writeText(value).catch(function() {});
          showToast('\u5df2\u590d\u5236');
        });
      });
      questionEl.addEventListener('click', function(e) { e.stopPropagation(); });
      answerEl.addEventListener('click', function(e) {
        e.stopPropagation();
        e.preventDefault();
        if (!String(currentAnswer || '').trim()) return;
        showFullTextPopup(currentAnswer, { title: 'AI \u56de\u7b54', markdown: true });
      });
      if (composerMode) {
        try { questionEl.focus(); } catch (e) {}
        setTimeout(function() { try { questionEl.focus(); } catch (e) {} }, 30);
      }
    });
  }

  async function handleAskSelection(selectionTextFromMenu) {
    var selectionText = getSelectedText(selectionTextFromMenu);
    if (!selectionText) {
      showToast('\u8bf7\u5148\u9009\u4e2d\u8981\u8be2\u95ee\u7684\u6587\u5b57', true);
      return;
    }
    var askLoading = showFillLoading(false, 1);
    setFillLoadingText(
      askLoading,
      'AI \u6b63\u5728\u5206\u6790\u9009\u4e2d\u5185\u5bb9...',
      '\u8bf7\u7a0d\u5019\uff0c\u56de\u7b54\u4f1a\u663e\u793a\u5728\u9884\u89c8\u754c\u9762'
    );
    try {
      const storage = await getAskApiStorage();
      const data = await callAskSelectionAI(storage, selectionText);
      hideFillLoading(askLoading);
      askLoading = null;
      await showAskPreview(data.question || selectionText, data.answer || '');
    } catch (err) {
      console.error('AI Form Filler ask error:', err);
      var msg = err && err.message === 'no_selection'
        ? '\u8bf7\u5148\u9009\u4e2d\u8981\u8be2\u95ee\u7684\u6587\u5b57'
        : '\u968f\u5904\u95ee\u5931\u8d25: ' + ((err && err.message) || '\u672a\u77e5\u9519\u8bef');
      showToast(msg, true);
    } finally {
      hideFillLoading(askLoading);
    }
  }


  function normalizeFieldKey(s) {
    return String(s || '').toLowerCase().replace(/[\s:：*（）()\-_/\\]+/g, '');
  }

  function findFieldByKey(fields, key) {
    if (!fields || !fields.length) return null;
    var raw = String(key || '').trim();
    var idx = parseInt(raw, 10);
    if (!isNaN(idx) && String(idx) === raw && idx >= 0 && idx < fields.length) return fields[idx];
    var hit = fields.find(function(f) { return f.name === raw || f.id === raw; });
    if (hit) return hit;
    var norm = normalizeFieldKey(raw);
    if (!norm) {
      if (fields.length === 1) return fields[0];
      return null;
    }
    hit = fields.find(function(f) {
      return (f.name && normalizeFieldKey(f.name) === norm) ||
             (f.id && normalizeFieldKey(f.id) === norm) ||
             (f.placeholder && normalizeFieldKey(f.placeholder) === norm) ||
             (f.label && normalizeFieldKey(f.label) === norm);
    });
    if (hit) return hit;
    hit = fields.find(function(f) {
      var ph = normalizeFieldKey(f.placeholder);
      var lb = normalizeFieldKey(f.label);
      return (ph && (ph.indexOf(norm) !== -1 || norm.indexOf(ph) !== -1)) ||
             (lb && (lb.indexOf(norm) !== -1 || norm.indexOf(lb) !== -1));
    });
    return hit || null;
  }

  function normalizeResultKeys(fields, result) {
    var out = {};
    var keys = Object.keys(result || {});
    for (var i = 0; i < keys.length; i++) {
      var field = findFieldByKey(fields, keys[i]);
      if (!field) continue;
      out[String(fields.indexOf(field))] = result[keys[i]];
    }
    if (Object.keys(out).length === 0 && keys.length === 1 && fields.length === 1) {
      var v = result[keys[0]];
      if (v !== undefined && v !== null && v !== '') out['0'] = v;
    }
    return out;
  }

  // 填充前留一份快照：选错表单也能一键回滚，比“判断更聪明”更靠谱
  function snapshotForUndo(inputArr) {
    try {
      var snap = [];
      inputArr.forEach(function(el) {
        if (!el || !el.isConnected) return;
        snap.push({
          el: el,
          value: el.isContentEditable ? el.textContent : el.value,
          checked: (el.type === 'checkbox' || el.type === 'radio') ? el.checked : null,
        });
      });
      lastFillSnapshot = snap.length ? snap : null;
    } catch (e) {
      lastFillSnapshot = null;
    }
  }

  function undoLastFill() {
    if (!lastFillSnapshot || !lastFillSnapshot.length) {
      showToast('没有可撤销的填充', true);
      return;
    }
    lastFillSnapshot.forEach(function(item) {
      var el = item.el;
      if (!el || !el.isConnected) return;
      try {
        if (item.checked !== null) {
          el.checked = item.checked;
        } else if (el.isContentEditable) {
          el.textContent = item.value;
        } else {
          var proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype
            : (el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype);
          var setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
          setter.call(el, item.value);
        }
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        el.classList.remove('aff-filled');
      } catch (e) {}
    });
    lastFillSnapshot = null;
    showToast('已撤销上一次填充');
  }

  function applyFill(fields, result, form, controlsOverride) {
    const inputArr = (controlsOverride && controlsOverride.length) ? controlsOverride : getVisibleControls(form);
    snapshotForUndo(inputArr);
    const nativeInputSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    const nativeTextareaSetter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
    console.log('[AIFF] applyFill called, result keys:', Object.keys(result), 'fields count:', fields.length);
    const keys = Object.keys(result);
    suppressLearningUntil = Date.now() + 500;
    for (let k = 0; k < keys.length; k++) {
      const idxStr = keys[k];
      var field = findFieldByKey(fields, idxStr);
      if (!field) continue;
      var idx = fields.indexOf(field);
      const value = result[idxStr];
      const groupEls = (field.controlIndexes || []).map(function(i) { return inputArr[i]; }).filter(Boolean);
      let el = null;
      if (groupEls.length) {
        el = groupEls[0];
      } else {
        for (let j = 0; j < inputArr.length; j++) {
          if ((inputArr[j].name === field.name || inputArr[j].id === field.name) && field.name) { el = inputArr[j]; break; }
        }
        if (!el && field.index < inputArr.length) el = inputArr[field.index];
      }
      console.log('[AIFF] filling field', idx, 'name:', field.name, 'value:', (isPasswordFieldDescriptor(field) || isSensitiveFieldDescriptor(field)) ? '********' : (typeof value === 'string' ? value.slice(0,50) : String(value).slice(0,50)));
      if (!el) continue;
      if (el.tagName === 'SELECT') {
        var selectTokens = splitChoiceValues(value);
        if (el.multiple) {
          for (var oi = 0; oi < el.options.length; oi++) {
            el.options[oi].selected = choiceMatchesAny(el.options[oi].value, el.options[oi].text || el.options[oi].textContent, selectTokens);
          }
        } else {
          var selectedValue = '';
          var opts = el.options;
          for (var oi2 = 0; oi2 < opts.length; oi2++) {
            if (choiceMatchesAny(opts[oi2].value, opts[oi2].text || opts[oi2].textContent, selectTokens)) {
              selectedValue = opts[oi2].value;
              break;
            }
          }
          if (selectedValue) el.value = selectedValue;
        }
      } else if (el.tagName === 'TEXTAREA') {
        nativeTextareaSetter.call(el, value);
      } else if (el.type === 'radio') {
        var targetTokens = splitChoiceValues(value);
        var radioGroup = groupEls.length
          ? groupEls.filter(function(c) { return c.type === 'radio'; })
          : getChoiceGroupControls(el, form).filter(function(r) { return r.type === 'radio'; });
        var target = null;
        for (var ri = 0; ri < radioGroup.length; ri++) {
          radioGroup[ri].checked = false;
          var radioLabel = controlLabel(radioGroup[ri]);
          if (choiceMatchesAny(radioGroup[ri].value, radioLabel, targetTokens)) target = radioGroup[ri];
        }
        if (target) {
          target.checked = true;
          el = target;
        } else {
          el = null;
        }
      } else if (el.type === 'checkbox') {
        var vals = splitChoiceValues(value);
        var cbs = groupEls.length
          ? groupEls.filter(function(c) { return c.type === 'checkbox'; })
          : getChoiceGroupControls(el, form).filter(function(c) { return c.type === 'checkbox'; });
        var matchedAny = false;
        cbs.forEach(function(cb) { cb.checked = false; });
        for (var vi = 0; vi < vals.length; vi++) {
          var v = vals[vi];
          for (var cbi = 0; cbi < cbs.length; cbi++) {
            var cbLabel = controlLabel(cbs[cbi]);
            if (choiceTokenMatches(cbs[cbi].value, cbLabel, v)) { cbs[cbi].checked = true; matchedAny = true; break; }
          }
        }
        el = matchedAny ? cbs[0] : null;
      } else if (el.isContentEditable) {
        el.textContent = value;
      } else {
        nativeInputSetter.call(el, value);
      }
      if (!el) continue;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      el.classList.add('aff-filled');
      el.addEventListener('animationend', function() { el.classList.remove('aff-filled'); }, { once: true });

    }
  }

  function makeDraggablePreview(panel) {
    if (!panel) return;
    var header = panel.querySelector("h3");
    if (!header) return;
    var dragging = false, startX = 0, startY = 0, origLeft = 0, origTop = 0, rectW = 0, rectH = 0;
    header.addEventListener("mousedown", function(e) {
      if (e.button !== 0) return;
      var t = e.target;
      if (t && t.closest && t.closest("button, a, input, select, textarea, label")) return;
      e.preventDefault();
      var rect = panel.getBoundingClientRect();
      dragging = true;
      startX = e.clientX;
      startY = e.clientY;
      origLeft = rect.left;
      origTop = rect.top;
      rectW = rect.width;
      rectH = rect.height;
      panel.style.transition = "none";
      panel.classList.add("aff-dragging");
      function onMove(ev) {
        if (!dragging) return;
        var win = panel.ownerDocument.defaultView || window;
        var left = origLeft + (ev.clientX - startX);
        var top = origTop + (ev.clientY - startY);
        left = Math.max(0, Math.min(left, win.innerWidth - rectW));
        top = Math.max(0, Math.min(top, win.innerHeight - rectH));
        panel.style.left = left + "px";
        panel.style.top = top + "px";
        panel.style.transform = "none";
      }
      function onUp() {
        if (!dragging) return;
        dragging = false;
        panel.classList.remove("aff-dragging");
        document.removeEventListener("mousemove", onMove);
        document.removeEventListener("mouseup", onUp);
      }
      document.addEventListener("mousemove", onMove);
      document.addEventListener("mouseup", onUp);
    });
  }

  function setActivePreviewCleanup(cleanup) {
    if (activePreviewCleanup && activePreviewCleanup !== cleanup) {
      try { activePreviewCleanup(); } catch (e) {}
    }
    activePreviewCleanup = cleanup;
  }

  function clearActivePreviewCleanup(cleanup) {
    if (activePreviewCleanup === cleanup) activePreviewCleanup = null;
  }

  function enablePreviewMinimize(overlay, title, onClose) {
    var panel = overlay ? overlay.querySelector('.aff-preview') : null;
    var header = panel ? panel.querySelector('h3') : null;
    if (!overlay || !panel || !header) return;

    var actions = document.createElement('span');
    actions.className = 'aff-preview-window-actions';
    var minimizeBtn = document.createElement('button');
    minimizeBtn.type = 'button';
    minimizeBtn.className = 'aff-preview-minimize';
    minimizeBtn.title = '\u6700\u5c0f\u5316';
    minimizeBtn.setAttribute('aria-label', '\u6700\u5c0f\u5316\u9884\u89c8');
    minimizeBtn.textContent = '\u2212';
    actions.appendChild(minimizeBtn);
    header.appendChild(actions);

    var minibar = document.createElement('div');
    minibar.className = 'aff-preview-minibar';
    minibar.hidden = true;
    var label = document.createElement('button');
    label.type = 'button';
    label.className = 'aff-preview-restore';
    label.title = '\u6062\u590d\u9884\u89c8';
    label.textContent = title || '\u9884\u89c8';
    var closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'aff-preview-minibar-close';
    closeBtn.title = '\u5173\u95ed\u9884\u89c8';
    closeBtn.setAttribute('aria-label', '\u5173\u95ed\u9884\u89c8');
    closeBtn.textContent = '\u00d7';
    minibar.appendChild(label);
    minibar.appendChild(closeBtn);
    overlay.appendChild(minibar);

    function minimize() {
      overlay.classList.add('aff-preview-minimized');
      minibar.hidden = false;
    }
    function restore() {
      overlay.classList.remove('aff-preview-minimized');
      minibar.hidden = true;
    }
    minimizeBtn.addEventListener('click', function(e) {
      e.preventDefault();
      e.stopPropagation();
      minimize();
    });
    label.addEventListener('click', function(e) {
      e.preventDefault();
      e.stopPropagation();
      restore();
    });
    closeBtn.addEventListener('click', function(e) {
      e.preventDefault();
      e.stopPropagation();
      if (typeof onClose === 'function') onClose();
    });
  }
  // 预览/随处问是"整页最外层"的弹窗：同源时挂到顶层文档（表单在 iframe 里时弹窗不会被框架裁掉），
  // 再交给 popover 顶层面板，页面自己再叠多高的 z-index 也压不住它。
  function overlayMountTarget() {
    try {
      if (window.top && window.top !== window) {
        var td = window.top.document;
        if (td && (td.body || td.documentElement)) return { doc: td, win: window.top };
      }
    } catch (e) {}
    return { doc: document, win: window };
  }

  function mountTopOverlay(overlay) {
    var host = overlayMountTarget();
    var doc = host.doc;
    var container = doc.body || doc.documentElement;
    if (!container) return overlay;
    overlay.style.zIndex = '2147483647';
    try { overlay.setAttribute('popover', 'manual'); } catch (e) {}
    container.appendChild(overlay);
    // top layer（Chrome 114+）：页面自己的弹层/浮窗无论如何都盖不到它
    try {
      if (typeof overlay.showPopover === 'function') overlay.showPopover();
      else overlay.removeAttribute('popover');
    } catch (e) {
      try { overlay.removeAttribute('popover'); } catch (e2) {}
    }
    return overlay;
  }

  function showPreview(fields, result, form, btn, profile, surveyMode, opts) {
    return new Promise(function(resolve) {
      const overlay = document.createElement('div');
      overlay.className = 'aff-preview-overlay';
      let itemsHtml = '';
      const keys = Object.keys(result);
      var profileValues = profile ? Object.values(profile).filter(function(v) { return v && v.length > 0; }) : [];
      function isFromProfile(value) {
        if (!value || !profileValues.length) return false;
        return profileValues.some(function(pv) { return pv === value; });
      }
      for (let i = 0; i < keys.length; i++) {
        const idxStr = keys[i];
        var field = findFieldByKey(fields, idxStr);
        if (!field) continue;
        const idx = fields.indexOf(field);
        const fullLabel = field.questionText || field.label || field.placeholder || field.name || '字段 ' + idx;
        const label = field.questionSummary || field.labelSummary || summarizeLongTitle(fullLabel);
        const labelTitle = fullLabel && fullLabel !== label ? ' title="' + escapeHtml(fullLabel) + '"' : '';
        var val = result[idxStr];
        if (!val) continue;
        var isPasswordPreview = isPasswordFieldDescriptor(field);
        var isSensitivePreview = isPasswordPreview || isSensitiveFieldDescriptor(field);
        var displayVal = isSensitivePreview ? '********' : val;
        var valueClass = 'aff-preview-value' + (isSensitivePreview ? ' aff-sensitive-value' : '');
        var valueAttr = isSensitivePreview ? ' data-idx="' + escapeHtml(idxStr) + '" data-hidden="true"' : '';
        // 一个字段命中多条候选（档案里有多条同类信息，或模型推荐的备选）→ 下拉让用户挑
        var candidates = opts && opts.candidates && opts.candidates[idxStr];
        var useSelect = !isSensitivePreview && candidates && candidates.length > 1;
        var valueHtml;
        if (useSelect) {
          var optionsHtml = '';
          for (var ci = 0; ci < candidates.length; ci++) {
            var candVal = String(candidates[ci]);
            var selected = candVal === String(val) ? ' selected' : '';
            optionsHtml += '<option value="' + escapeHtml(candVal) + '"' + selected + '>' + escapeHtml(candVal) + '</option>';
          }
          valueHtml = '<select class="aff-preview-select" data-idx="' + escapeHtml(idxStr) + '">' + optionsHtml + '</select>';
        } else {
          valueHtml = '<span class="' + valueClass + '"' + valueAttr + '>' + escapeHtml(displayVal) + '</span>';
        }
        var copyButton = (isSensitivePreview || useSelect) ? '' : '<button class="aff-copy-btn" data-val="' + escapeHtml(val) + '" title="复制">&#9112;</button>';
        var revealButton = isSensitivePreview ? '<button class="aff-reveal-btn" data-idx="' + escapeHtml(idxStr) + '" aria-pressed="false" title="' + (isPasswordPreview ? '显示密码明文' : '显示敏感字段明文') + '">显示</button>' : '';
        itemsHtml += '<div class="aff-preview-item">' +
          '<input type="checkbox" class="aff-preview-check" data-idx="' + idxStr + '" checked>' +
          '<span class="aff-preview-label"' + labelTitle + '>' + escapeHtml(label) + '</span>' +
          valueHtml +
          (isFromProfile(val) ? ' <span class="aff-badge aff-badge-profile">档案</span>' : ' <span class="aff-badge aff-badge-ai">AI推荐</span>') +
          revealButton +
          copyButton +
          '</div>';
      }
      var noticeText = opts && opts.notice ? String(opts.notice) : '';
      var targetText = opts && opts.target ? String(opts.target) : '';
      overlay.innerHTML = '<div class="aff-preview">' +
        '<h3><span class="aff-drag-grip">⠿</span>' + (surveyMode ? '问卷/试卷作答预览' : '预览填充内容') + '</h3>' +
        (targetText ? '<div class="aff-preview-target">' + escapeHtml(targetText) + '</div>' : '') +
        (noticeText ? '<div class="aff-preview-notice">' + escapeHtml(noticeText) + '</div>' : '') +
        itemsHtml +
        '<div class="aff-preview-actions">' +
        '<button id="aff-cancel">取消</button>' +
        '<button id="aff-confirm" class="aff-primary">确认填充</button>' +
        '</div></div>';
      mountTopOverlay(overlay);
      var closed = false;
      function cleanupActiveFillPreview() { cancelPreview(); }
      function cancelPreview() {
        if (closed) return;
        closed = true;
        overlay.remove();
        clearActivePreviewCleanup(cleanupActiveFillPreview);
        resetButton(btn, surveyMode);
        resolve(false);
      }
      setActivePreviewCleanup(cleanupActiveFillPreview);
      enablePreviewMinimize(overlay, surveyMode ? '\u95ee\u5377/\u8bd5\u5377\u9884\u89c8' : '\u9884\u89c8\u586b\u5145', cancelPreview);
      makeDraggablePreview(overlay.querySelector('.aff-preview'));
      overlay.querySelector('#aff-cancel').onclick = function() {
        cancelPreview();
      };
      overlay.querySelectorAll('.aff-copy-btn').forEach(function(btn) {
        btn.addEventListener('click', function(e) {
          e.stopPropagation(); e.preventDefault();
          navigator.clipboard.writeText(btn.getAttribute('data-val'));
          
        });
      });
      overlay.querySelectorAll('.aff-reveal-btn').forEach(function(revealBtn) {
        revealBtn.addEventListener('click', function(e) {
          e.stopPropagation(); e.preventDefault();
          var idx = revealBtn.getAttribute('data-idx');
          var row = revealBtn.closest('.aff-preview-item');
          var valueEl = row ? row.querySelector('.aff-preview-value') : null;
          if (!valueEl) return;
          var revealField = findFieldByKey(fields, idx);
          var isPwdReveal = revealField && isPasswordFieldDescriptor(revealField);
          var showTitle = isPwdReveal ? '显示密码明文' : '显示敏感字段明文';
          var hideTitle = isPwdReveal ? '隐藏密码明文' : '隐藏敏感字段明文';
          var isShown = revealBtn.getAttribute('aria-pressed') === 'true';
          if (isShown) {
            valueEl.textContent = '********';
            valueEl.setAttribute('data-hidden', 'true');
            revealBtn.setAttribute('aria-pressed', 'false');
            revealBtn.setAttribute('title', showTitle);
            revealBtn.textContent = '显示';
          } else {
            valueEl.textContent = result[idx] || '';
            valueEl.setAttribute('data-hidden', 'false');
            revealBtn.setAttribute('aria-pressed', 'true');
            revealBtn.setAttribute('title', hideTitle);
            revealBtn.textContent = '隐藏';
          }
        });
      });
      // Click on value to show full text
      overlay.querySelectorAll('.aff-preview-value').forEach(function(v) {
        v.addEventListener('click', function(e) { e.stopPropagation(); e.preventDefault();
          showFullTextPopup(v.textContent);
        });
      });
      overlay.querySelector('#aff-confirm').onclick = function() {
        if (closed) return;
        closed = true;
        clearActivePreviewCleanup(cleanupActiveFillPreview);
        overlay.remove();
        var filtered = {};
        var picked = {};
        overlay.querySelectorAll('.aff-preview-select').forEach(function(sel) {
          picked[sel.getAttribute('data-idx')] = sel.value;
        });
        var checks = overlay.querySelectorAll('.aff-preview-check');
        checks.forEach(function(cb) {
          if (cb.checked) {
            var k = cb.getAttribute('data-idx');
            var chosen = Object.prototype.hasOwnProperty.call(picked, k) ? picked[k] : result[k];
            if (chosen) filtered[k] = chosen;
          }
        });
        applyFill(fields, filtered, form);
        if (!surveyMode) autoLearnFromAI(filtered, profile, fields);
        incrementDailyCount();
        if (!surveyMode) attachLearningListener(form);
        var cnt = Object.keys(filtered).length;
        showToast(surveyMode ? ('已生成 ' + cnt + ' 个作答') : ('已填充 ' + cnt + ' 个字段'));
        resolve(true);
      };
      // click-to-close removed
    });
  }


  
  
  var learningMode = false;
  var learningSetting = true;
  var suppressLearningUntil = 0;
  var learningDirtyControls = new WeakSet();
  function refreshLearningEntitlement() {
    try {
      chrome.runtime.sendMessage({ type: 'getStatus' }, function(status) {
        if (chrome.runtime.lastError || !status) return;
        if (typeof status.licenseActive === 'boolean') licenseActive = status.licenseActive === true;
        if (typeof status.aiTotalUsage === 'number') aiTotalUsage = status.aiTotalUsage;
        learningMode = learningSetting && licenseActive === true;
      });
    } catch (e) {}
  }
  chrome.storage.sync.get(['learningMode', 'licenseActive'], function(d) {
    learningSetting = d.learningMode !== false;
    learningMode = learningSetting && d.licenseActive === true;
    refreshLearningEntitlement();
  });
  chrome.storage.onChanged.addListener(function(changes) {
    if (changes.learningMode) learningSetting = changes.learningMode.newValue !== false;
    if (changes.licenseActive) licenseActive = changes.licenseActive.newValue === true;
    learningMode = learningSetting && licenseActive === true;
    if (changes.learningMode || changes.licenseActive || changes.licenseKey) refreshLearningEntitlement();
  });

  
  function attachLearningListener(form) {
    if (!form || form._learningAttached) return;
    form._learningAttached = true;
    function onLearningEvent(e) {
      var el = e.target;
      if (el && el.closest) el = el.closest(FIELD_SELECTOR);
      if (!isLearnableElement(el)) return;
      if (Date.now() < suppressLearningUntil) return;
      if (el.type === 'radio' || el.type === 'checkbox' || el.tagName === 'SELECT') {
        learnFieldDirect(el, form);
        return;
      }
      if (e.type === 'input') {
        learningDirtyControls.add(el);
        return;
      }
      if (e.type === 'focusout' && learningDirtyControls.has(el)) {
        learningDirtyControls.delete(el);
        learnFieldDirect(el, form);
      }
    }
    form.addEventListener('input', onLearningEvent, true);
    form.addEventListener('change', onLearningEvent, true);
    form.addEventListener('focusout', onLearningEvent, true);
  }

  function isLearnableElement(el) {
    if (!el || el.disabled || el.readOnly || isSensitiveField(el)) return false;
    if (el.isContentEditable) return true;
    return el.type === 'radio' ||
      el.type === 'checkbox' ||
      el.tagName === 'SELECT' ||
      el.tagName === 'TEXTAREA' ||
      el.type === 'text' ||
      el.type === 'email' ||
      el.type === 'tel' ||
      el.type === 'url' ||
      el.type === 'number' ||
      el.type === 'search';
  }

  function isGenericLearningKey(key) {
    return !key ||
      /^field[_-]?\d*$/i.test(key) ||
      /^custom[_-]?\d*$/i.test(key) ||
      /^hiddentextarea$/i.test(key);
  }

  function getLearningKeyForElement(el, form) {
    var rawKey = el ? (el.name || el.id || el.getAttribute('data-name') || '') : '';
    var label = findLabel(el, form);
    var summary = summarizeLongTitle(label);
    if (summary && el && (el.type === 'radio' || el.type === 'checkbox')) return summary;
    if (summary && (isGenericLearningKey(rawKey) || normalizeLabelText(label).length > LONG_TITLE_LIMIT)) return summary;
    if (rawKey && !isGenericLearningKey(rawKey)) return rawKey;
    if (summary) return summary;
    if (el && el.placeholder) return el.placeholder;
    return rawKey && !isGenericLearningKey(rawKey) ? rawKey : '';
  }

  function getLearningKeyForField(field) {
    if (!field) return '';
    var key = field.labelSummary || field.questionSummary || summarizeLongTitle(field.label || field.questionText || field.question || '');
    if (key) return key;
    key = field.name || field.id || '';
    return isGenericLearningKey(key) ? '' : key;
  }

  function parseChoiceOptions(optionText) {
    var map = {};
    String(optionText || '').split(/\s*,\s*/).forEach(function(part) {
      var idx = part.lastIndexOf(':');
      if (idx <= 0) return;
      var label = normalizeLabelText(part.slice(0, idx));
      var value = normalizeLabelText(part.slice(idx + 1));
      if (label && value) map[value] = label;
    });
    return map;
  }

  function normalizeChoiceLearningValue(field, value) {
    if (!field || !value) return value;
    var optionText = '';
    if (field.type === 'checkbox') optionText = field.checkboxOptions;
    else if (field.type === 'radio') optionText = field.radioOptions;
    else if (field.tag === 'select' || field.type === 'select-one' || field.type === 'select-multiple') optionText = field.selectOptions;
    else return value;
    var optionMap = parseChoiceOptions(optionText);
    if (!Object.keys(optionMap).length) return value;
    var parts = splitChoiceValues(value);
    var mapped = parts.map(function(part) {
      var clean = normalizeLabelText(part);
      return optionMap[clean] || clean;
    });
    return mapped.join(',');
  }

  function learnFieldDirect(el, form) {
    if (!learningMode) return;
    var key = getLearningKeyForElement(el, form || document);
    if (!key) return;
    var val;
    if (el.type === 'radio') {
      var scope = form || document;
      var cr = el.name ? scope.querySelector('input[type="radio"][name="' + CSS.escape(el.name) + '"]:checked') : (el.checked ? el : null);
      val = cr ? (controlLabel(cr) || cr.value) : (controlLabel(el) || el.value);
    } else if (el.type === 'checkbox') {
      var cbs = getChoiceGroupControls(el, form || document).filter(function(c) { return c.type === 'checkbox' && c.checked; });
      var cbVals = [];
      cbs.forEach(function(c) { cbVals.push(controlLabel(c) || c.value || 'checked'); });
      val = cbVals.join(',');
    } else if (el.tagName === 'SELECT') {
      var selectedOptions = Array.from(el.selectedOptions || []).map(function(o) {
        return normalizeLabelText(o.text || o.textContent) || o.value;
      });
      val = selectedOptions.join(',');
    } else if (el.isContentEditable) {
      val = (el.textContent || '').trim();
    } else {
      val = el.value.trim();
    }
    if (!val || val.length < 1 || val.length > 2000) return;
    chrome.storage.local.get(['profile'], function(d) {
      var profile = d.profile || {};
      if (profile[key] === val) return;
      if (!canAddProfileKey(profile, key)) {
        showToast('自定义档案字段已达 100 个，未继续学习新字段', true);
        return;
      }
      profile[key] = String(val);
      chrome.storage.local.set({ profile: profile }, function() {
        var shortVal = String(val).length > 60 ? String(val).slice(0, 57) + '...' : String(val);
        showToast('已学习: ' + key + ' = ' + shortVal);
      });
    });
  }

  function autoLearnFromAI(result, profile, fields) {
    if (!learningMode || !profile) return;
    if (fields && fields[0] && fields[0].surveyMode) return;
    if (!licenseActive && getAiTotalCount() >= FREE_AI_TOTAL_LIMIT) return;
    var learned = 0;
    var updated = 0;
    var customCount = getCustomProfileFieldCount(profile);
    var profileVals = Object.values(profile).filter(function(v) { return v && String(v).length > 0; });
    Object.keys(result).forEach(function(k) {
      var val = result[k];
      if (!val || String(val).length < 1 || String(val).length > 2000) return;
      if (profileVals.some(function(pv) { return String(pv) === String(val); })) return;
      // Find field by index or name
      var field = fields ? (fields[k] || fields.find(function(f) { return f.name === k; })) : null;
      if (field && isSensitiveFieldDescriptor(field)) return;
      var key = getLearningKeyForField(field);
      if (!key) return;
      val = normalizeChoiceLearningValue(field, val);
      var hasKey = Object.prototype.hasOwnProperty.call(profile, key);
      if (!hasKey) {
        if (!isDefaultProfileKey(key) && customCount >= CUSTOM_PROFILE_FIELD_LIMIT) return;
        profile[key] = String(val);
        if (!isDefaultProfileKey(key)) customCount++;
        learned++;
      } else if (profile[key] !== String(val)) {
        profile[key] = String(val);
        updated++;
      }
    });
    if (learned > 0 || updated > 0) {
      chrome.storage.local.set({ profile: profile }, function() {
        var msg = learned > 0 && updated > 0
          ? ('已学习 ' + learned + ' 个字段，更新 ' + updated + ' 个字段')
          : learned > 0
            ? ('已学习 ' + learned + ' 个 AI 生成字段')
            : ('已更新 ' + updated + ' 个已学习字段');
        showToast(msg);
      });
    }
  }

  function incrementDailyCount() {
    dailyCount++;
    chrome.storage.sync.set({ totalCount: dailyCount });
  }

  function showFullTextPopup(text, options) {
    var opts = options || {};
    var title = opts.title || '\u5b8c\u6574\u5185\u5bb9';
    var bodyClass = 'aff-text-popup-body' + (opts.markdown ? ' aff-markdown aff-text-popup-markdown' : '');
    var bodyHtml = opts.markdown ? renderAskMarkdown(text) : escapeHtml(text);
    var popup = document.createElement('div');
    popup.className = 'aff-text-popup-overlay';
    popup.innerHTML = '<div class="aff-text-popup"><div class="aff-text-popup-header">完整内容<button class="aff-text-popup-close">&times;</button></div><div class="aff-text-popup-body">' + escapeHtml(text) + '</div></div>';
    popup.innerHTML = '<div class="aff-text-popup"><div class="aff-text-popup-header">' + escapeHtml(title) + '<button class="aff-text-popup-close">&times;</button></div><div class="' + bodyClass + '">' + bodyHtml + '</div></div>';
    mountTopOverlay(popup);
    popup.querySelector('.aff-text-popup-close').onclick = function() { popup.remove(); };
    popup.addEventListener('click', function(e) { if (e.target === popup) popup.remove(); });
  }
function showToast(msg, isError, action) {
    const toast = document.createElement('div');
    toast.className = 'aff-toast' + (isError ? ' aff-error' : '');
    var text = document.createElement('span');
    text.className = 'aff-toast-text';
    text.textContent = msg;
    toast.appendChild(text);
    if (typeof action === 'function') {
      var undoBtn = document.createElement('button');
      undoBtn.className = 'aff-toast-action';
      undoBtn.textContent = '撤销';
      undoBtn.addEventListener('click', function(e) {
        e.preventDefault();
        e.stopPropagation();
        toast.remove();
        action();
      });
      toast.appendChild(undoBtn);
    }
    document.body.appendChild(toast);
    setTimeout(function() { toast.remove(); }, 2500);
  }

  function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
  }

  
  // Keyboard shortcut handler
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.type === 'triggerAskSelection') {
      handleAskSelection(msg.selectionText || '').catch(function(err) {
        showToast('\u968f\u5904\u95ee\u5931\u8d25: ' + ((err && err.message) || '\u672a\u77e5\u9519\u8bef'), true);
      });
      sendResponse({ ok: true });
      return;
    }
    if (msg.type === 'triggerFill') {
      // 快捷键路径只看"页面上真正选中的文字"；光标在输入框里（哪怕站点自动全选）一律按填表处理
      var selectedText = getSelectedText('', { skipInputSelection: true });
      if (selectedText) {
        handleAskSelection(selectedText).catch(function(err) {
          showToast('\u968f\u5904\u95ee\u5931\u8d25: ' + ((err && err.message) || '\u672a\u77e5\u9519\u8bef'), true);
        });
        sendResponse({ ok: true, mode: 'ask' });
        return;
      }
      if (window.top !== window) {
        // 子框架只在自身确实有表单时接手填充，否则静默退出：
        // 选区在 iframe 里时由后台转给顶层页面处理，子框架不该弹“没检测到表单”
        if (!activeForm && !document.querySelector('form') && !findFallbackFormContainer()) {
          sendResponse({ ok: true, ignored: true });
          return;
        }
      }
      if (msg.source === 'contextMenu') {
        var rightClicked = lastRightClickedField;
        if (!rightClicked || !isFillableElement(rightClicked)) {
          var activeEl = document.activeElement;
          rightClicked = activeEl && activeEl.closest ? activeEl.closest(FIELD_SELECTOR) : null;
        }
        if (!rightClicked || !isFillableElement(rightClicked)) {
          showToast('\u8fd9\u91cc\u6ca1\u6709\u53ef\u586b\u5199\u7684\u8f93\u5165\u6846\uff1b\u60f3\u968f\u5904\u95ee\uff0c\u5148\u9009\u4e2d\u6587\u5b57\u518d\u53f3\u952e', true);
          sendResponse({ ok: false });
          return;
        }
        var singleForm = rightClicked.closest('form, [role="form"]') || findFormContainer(rightClicked);
        if (!singleForm) {
          showToast('未检测到可填充的表单', true);
          sendResponse({ ok: false });
          return;
        }
        var singleBtn = currentBtn || {
          classList: { add: function() {}, remove: function() {} },
          innerHTML: '',
          getAttribute: function() { return null; }
        };
        handleFill(singleForm, singleBtn, rightClicked, looksLikeSurvey(singleForm));
        sendResponse({ ok: true });
        return;
      }
      // 目标由光标决定，不再用"页面上第一个 form"兜底
      var target = resolveFillTarget();
      if (!target) {
        // 快捷键只负责填表：没有任何可填字段时给一句可执行提示，绝不弹随处问。
        // 随处问的唯一触发条件是"页面上真的选中了文字"（或右键菜单显式进入）。
        showToast('没找到可填写的表单：把光标点进要填的输入框（搜索框也可以），或把鼠标停到那张表上再按快捷键；想让我回答或分析内容，先选中网页文字再按快捷键', true);
        sendResponse({ ok: true, mode: 'no-target' });
        return;
      }
      if (target.kind === 'blocked') {
        // 光标在密码/验证码/只读等不可填控件里：给明确提示，绝不弹随处问
        fillResolvedTarget(target);
        sendResponse({ ok: true, mode: 'blocked' });
        return;
      }
      if (target.kind === 'ambiguous') {
        // 多个表单且没有光标：不静默猜，让用户选一个
        openFormPicker(target.candidates);
        sendResponse({ ok: true, mode: 'pick' });
        return;
      }
      fillResolvedTarget(target);
      sendResponse({ ok: true });
    }
  });

const observer = new MutationObserver(function(mutations) {
    mutations.forEach(function(m) {
      m.addedNodes.forEach(function(node) {
        if (node.nodeType === 1) {
          if (node.tagName === 'FORM') attachToForm(node);
          if (node.querySelectorAll) {
            node.querySelectorAll('form').forEach(attachToForm);
          }
        }
      });
    });
  });
  observer.observe(document.body, { childList: true, subtree: true });
})();


















